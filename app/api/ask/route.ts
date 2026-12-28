import Anthropic from '@anthropic-ai/sdk';
import pg from 'pg';
import { OWNER, ask, readQuestion, type Services } from '../../../lib/ask.ts';
import { readAuthConfig } from '../../../lib/auth.ts';
import { readSession } from '../../../lib/session.ts';
import { createVoyageEmbedder } from '../../../lib/voyage.ts';

export const runtime = 'nodejs';
export const maxDuration = 60;

// How long one attempt to use each service may take. Together they can be more than `maxDuration`,
// so `ask` also has a deadline for the whole question.
const DATABASE_TIMEOUT_MS = 5000;
const EMBEDDING_TIMEOUT_MS = 5000;
const ANSWER_TIMEOUT_MS = 45_000;

/** Made on the first question, so that the build needs no keys. */
let services: Services | undefined;

function connect(): Services {
    if (services) return services;
    const { ANTHROPIC_API_KEY, VOYAGE_API_KEY, DATABASE_URL, RATE_LIMIT_SECRET } = process.env;
    if (!ANTHROPIC_API_KEY || !VOYAGE_API_KEY || !DATABASE_URL || !RATE_LIMIT_SECRET) {
        throw new Error('An environment variable is not set');
    }
    const db = new pg.Pool({
        connectionString: DATABASE_URL,
        max: 3,
        connectionTimeoutMillis: DATABASE_TIMEOUT_MS,
        query_timeout: DATABASE_TIMEOUT_MS
    });
    // Unhandled, an idle connection's error would end the process and print the whole error
    db.on('error', () => {});
    services = {
        db,
        // No retries, here or for Claude: a visitor is waiting, and there is no time for them
        embedder: createVoyageEmbedder(
            VOYAGE_API_KEY,
            (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(EMBEDDING_TIMEOUT_MS) }),
            undefined,
            0
        ),
        claude: new Anthropic({ apiKey: ANTHROPIC_API_KEY, timeout: ANSWER_TIMEOUT_MS, maxRetries: 0 }),
        rateLimitSecret: RATE_LIMIT_SECRET
    };
    return services;
}

/** The visitor's IP address, from the header Vercel sets. Another host needs its own version of this. */
function clientIp(headers: Headers): string {
    return headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
}

/** Who is asking: the owner, only with a session that can be verified, or else a visitor's address. */
function asker(headers: Headers): string | typeof OWNER {
    const config = readAuthConfig(process.env);
    return config && readSession(headers.get('cookie'), config) ? OWNER : clientIp(headers);
}

export async function POST(request: Request): Promise<Response> {
    const read = await readQuestion(request);
    const { status, body } = 'status' in read ? read : await ask(read.question, asker(request.headers), connect);
    return Response.json(body, { status });
}
