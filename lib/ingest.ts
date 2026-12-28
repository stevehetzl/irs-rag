import { chunkPublication, type Passage } from './chunk.ts';
import type { Embedder } from './embeddings.ts';
import { parsePublication } from './parse-publication.ts';

/** The only addresses that are downloaded. */
const ALLOWED_PREFIX = 'https://www.irs.gov/publications/';
/** Names no person, project or contact. */
const USER_AGENT = 'Mozilla/5.0 (compatible; publication-loader/1.0)';
/** How long one download may take, body included. */
export const DOWNLOAD_TIMEOUT_MS = 60_000;

/** A publication to load, as listed in publications.json. */
export type Source = {
    /** For example "501". */
    number: string;
    url: string;
};

/** Where passages are kept. */
export interface PassageStore {
    /** Replaces everything stored for the passages' publication, or on an error nothing. */
    replacePublication(passages: Passage[], embeddings: number[][], model: string): Promise<void>;
}

export type Outcome =
    | {
          number: string;
          ok: true;
          title: string;
          taxYear: number;
          sections: number;
          passages: number;
          /** The notes added to its lookup tables, to be checked against the publication. */
          lookupNotes?: string[];
      }
    | { number: string; ok: false; error: string };

export type IngestOptions = {
    publications: Source[];
    fetch: typeof globalThis.fetch;
    /** What embeds and keeps the passages. Without it this is a dry run, which writes nothing. */
    load?: { embedder: Embedder; store: PassageStore };
    /** Called as each publication finishes. */
    report?: (outcome: Outcome) => void;
    timeoutMs?: number;
};

/**
 * Downloads, parses, chunks, embeds and stores each publication, one at a time. One that fails
 * keeps what was stored for it before, and the rest are still loaded.
 */
export async function ingest({
    publications,
    fetch,
    load,
    report,
    timeoutMs = DOWNLOAD_TIMEOUT_MS
}: IngestOptions): Promise<Outcome[]> {
    const outcomes: Outcome[] = [];
    for (const { number, url } of publications) {
        let outcome: Outcome;
        try {
            const publication = parsePublication(await download(url, fetch, timeoutMs), number, url);
            const passages = chunkPublication(publication);
            if (load) {
                const { embedder, store } = load;
                const embeddings = await embedder.embedDocuments(passages.map(textToEmbed));
                await storePassages(store, passages, embeddings, embedder.model);
            }
            outcome = {
                number,
                ok: true,
                title: publication.title,
                taxYear: publication.taxYear,
                sections: publication.sections.length,
                passages: passages.length,
                ...(publication.lookupNotes && { lookupNotes: publication.lookupNotes })
            };
        } catch (error) {
            outcome = { number, ok: false, error: error instanceof Error ? error.message : 'Unknown error' };
        }
        outcomes.push(outcome);
        report?.(outcome);
    }
    return outcomes;
}

/**
 * Reads the command's arguments: publication numbers, none meaning all of them, and `--dry-run`.
 * Anything else is an error, so that a mistyped option never starts a real load.
 */
export function readArguments(args: string[], publications: Source[]): { dryRun: boolean; chosen: Source[] } {
    const numbers = args.filter((arg) => arg !== '--dry-run');
    const unknown = numbers.find((arg) => !publications.some(({ number }) => number === arg));
    if (unknown !== undefined) {
        const known = publications.map(({ number }) => number).join(', ');
        throw new Error(`Unknown argument "${unknown}". Give --dry-run or publication numbers from: ${known}`);
    }
    return {
        dryRun: args.includes('--dry-run'),
        chosen: numbers.length ? publications.filter(({ number }) => numbers.includes(number)) : publications
    };
}

/** The headings and the text, so that a passage is also found by its section. */
function textToEmbed({ headings, text }: Passage): string {
    return headings.length ? `${headings.join(' > ')}\n\n${text}` : text;
}

async function download(url: string, fetch: typeof globalThis.fetch, timeoutMs: number): Promise<string> {
    // Parsed first, which resolves any "..", so the address that is checked is the one fetched
    const address = URL.canParse(url) ? new URL(url).href : '';
    if (!address.startsWith(ALLOWED_PREFIX)) {
        throw new Error(`Refused to download ${url}: it does not start with ${ALLOWED_PREFIX}`);
    }
    const signal = AbortSignal.timeout(timeoutMs);
    let status: number;
    try {
        // A redirect is not followed, since it could lead anywhere
        const response = await fetch(address, { headers: { 'User-Agent': USER_AGENT }, redirect: 'manual', signal });
        if (response.ok) return await response.text();
        status = response.status;
        await response.body?.cancel();
    } catch {
        const reason = signal.aborted ? 'it took too long' : 'the connection failed';
        throw new Error(`Could not download ${address}: ${reason}`);
    }
    throw new Error(`Could not download ${address}: status ${status}`);
}

async function storePassages(store: PassageStore, passages: Passage[], embeddings: number[][], model: string) {
    try {
        await store.replacePublication(passages, embeddings, model);
    } catch (error) {
        // Only the code: a database error's message can name the host or the user
        const code = (error as { code?: unknown } | null)?.code ?? 'no error code';
        throw new Error(`Could not store the passages (${code}). Check DATABASE_URL and run npm run db:setup.`);
    }
}
