import { writeAnswer, type Answer, type AnswerClient } from './answer.ts';
import type { Embedder } from './embeddings.ts';
import { LIMITS, countQuestion, hashVisitor, type LimitReached } from './limits.ts';
import { searchPassages, type Queryable } from './store.ts';

/** The length of a question, after trimming. */
export const MIN_QUESTION_CHARACTERS = 3;
export const MAX_QUESTION_CHARACTERS = 500;
/** The largest request body that is read. The longest question fits, even with every character escaped. */
export const MAX_BODY_BYTES = 4096;
/**
 * How long answering a question may take in all. It is under the route's `maxDuration`, so that a
 * slow question still gets a reply and is logged, instead of being cut off by the host.
 */
export const DEADLINE_MS = 55_000;
/** Given to `ask` in place of an IP address for the signed-in owner, whom no limit holds. */
export const OWNER = Symbol('owner');

const LIMIT_MESSAGES: Record<LimitReached, string> = {
    visitor: `You have reached the limit of ${LIMITS.visitorPerHour} questions an hour. Please try again later.`,
    site: `This site has reached its limit of ${LIMITS.sitePerDay} questions a day. Please try again tomorrow.`
};
const UNAVAILABLE = 'The question could not be answered right now. Please try again later.';

/** What answering a question needs. */
export type Services = {
    db: Queryable;
    embedder: Embedder;
    claude: AnswerClient;
    /** The key for the HMAC of a visitor's IP address. */
    rateLimitSecret: string;
};

/** The status and the JSON body to respond with. */
export type Reply = { status: number; body: Answer | { error: string } };

type Step = 'setup' | 'limit check' | 'embedding' | 'search' | 'answer';

/** The `question` of a request's JSON body, or the reply that refuses the body. */
export async function readQuestion(request: Request): Promise<{ question: unknown } | Reply> {
    try {
        const text = await readText(request, MAX_BODY_BYTES);
        if (text === null) return refuse(413, 'The request is too large.');
        return { question: (JSON.parse(text) as { question?: unknown } | null)?.question };
    } catch {
        return refuse(400, 'Send JSON like {"question": "..."}.');
    }
}

/**
 * Answers a question, if it is one and no limit is reached. `asker` is the visitor's IP address, or
 * `OWNER`, whose questions are not counted. `connect` gives the clients, and is only called for a
 * question that could be answered. A failure is logged as the step and the error's status, and
 * nothing else: a provider's error can hold a key or the question.
 */
export async function ask(
    question: unknown,
    asker: string | typeof OWNER,
    connect: () => Services,
    log: (message: string) => void = console.error,
    deadlineMs: number = DEADLINE_MS
): Promise<Reply> {
    const text = typeof question === 'string' ? question.trim() : '';
    if (text.length < MIN_QUESTION_CHARACTERS || text.length > MAX_QUESTION_CHARACTERS) {
        return refuse(
            400,
            `The question must be ${MIN_QUESTION_CHARACTERS} to ${MAX_QUESTION_CHARACTERS} characters.`
        );
    }
    let step: Step = 'setup';
    let late = false;
    // After the deadline, the step still running must not lead to another one
    const start = (next: Step) => {
        if (late) throw new Error('The deadline passed');
        step = next;
    };
    const answer = async (): Promise<Reply> => {
        const { db, embedder, claude, rateLimitSecret } = connect();
        if (asker !== OWNER) {
            start('limit check');
            const reached = await countQuestion(db, hashVisitor(asker, rateLimitSecret));
            if (reached) return refuse(429, LIMIT_MESSAGES[reached]);
        }
        start('embedding');
        const embedding = await embedder.embedQuery(text);
        start('search');
        const matches = await searchPassages(db, embedding, embedder.model);
        start('answer');
        const passages = matches.map(({ passage }) => passage);
        return { status: 200, body: await writeAnswer(claude, text, passages) };
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            late = true;
            reject(new Error('The deadline passed'));
        }, deadlineMs);
    });
    try {
        return await Promise.race([answer(), deadline]);
    } catch (error) {
        const status = (error as { status?: unknown } | null)?.status;
        log(`Ask failed at the ${step} step (status ${typeof status === 'number' ? status : 'none'})`);
        return refuse(503, UNAVAILABLE);
    } finally {
        clearTimeout(timer);
    }
}

function refuse(status: number, error: string): Reply {
    return { status, body: { error } };
}

/** The request's body, or null when it is over the limit, whatever length its headers claim. */
async function readText(request: Request, maxBytes: number): Promise<string | null> {
    if (!request.body) return '';
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let bytes = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) return text + decoder.decode();
        bytes += value.byteLength;
        if (bytes > maxBytes) {
            await reader.cancel();
            return null;
        }
        text += decoder.decode(value, { stream: true });
    }
}
