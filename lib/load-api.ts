import type { AuthConfig } from './auth.ts';
import type { Source } from './ingest.ts';
import { LIST_LIMIT, type Jobs } from './job-store.ts';
import type { LoadedPublication } from './library.ts';
import { readSession } from './session.ts';

// The owner's routes for listing, loading and removing publications, and for what was seen of the loads.
// Each function answers one route. The session is checked on every request, and the origin on those that
// change something.

export type LoadServices = {
    jobs: Jobs;
    /** The publications the database holds. */
    publications: () => Promise<LoadedPublication[]>;
    /** Runs the waiting jobs (lib/load-job.ts), or null when a key that it needs is not set. */
    work: (() => Promise<void>) | null;
};

export type LoadApi = {
    /** Null when sign-in is not set up, which makes every route a 404. */
    config: AuthConfig | null;
    /** The publications that can be loaded, from catalog.json. */
    catalog: Source[];
    /** Gives the clients. Only called for a request that is allowed. */
    connect: () => LoadServices;
    log?: (message: string) => void;
};

/** Runs a task after the response is sent. */
export type Defer = (task: () => Promise<void>) => void;

const NOT_LISTED = 'That publication is not on the list.';
const NO_TABLE = 'The database is not set up for loading publications. Run npm run db:setup.';
const NO_KEY = 'Loading is not set up: VOYAGE_API_KEY is missing.';
const UNAVAILABLE = 'That could not be done right now. Please try again later.';
/** The largest id that the database's column takes. */
const MAX_ID = 2_147_483_647;

/**
 * `POST /api/jobs` with `{"publication": "501"}`: makes a job that waits for its turn, and answers
 * at once. A publication that already has an unfinished job gets that one, not a second.
 */
export async function startJob(request: Request, api: LoadApi, defer: Defer): Promise<Response> {
    const refused = refuse(request, api.config, true);
    if (refused) return refused;
    let publication: unknown;
    try {
        publication = ((await request.json()) as { publication?: unknown } | null)?.publication;
    } catch {
        return reply(400, { error: 'Send JSON like {"publication": "501"}.' });
    }
    const source = api.catalog.find(({ number }) => number === publication);
    if (!source) return reply(400, { error: NOT_LISTED });
    return answer('Starting a load', api, async () => {
        const { jobs, work } = api.connect();
        if (!work) return reply(503, { error: NO_KEY });
        const job = await jobs.create(source.number);
        defer(work);
        return reply(202, { job });
    });
}

/**
 * `GET /api/jobs`: the jobs, newest first. One that waits while none runs was left behind, by a run
 * that ran out of time or was cut off, so this also starts it.
 */
export async function listJobs(request: Request, api: LoadApi, defer: Defer): Promise<Response> {
    const refused = refuse(request, api.config, false);
    if (refused) return refused;
    return answer('Listing the loads', api, async () => {
        const { jobs, work } = api.connect();
        const list = await jobs.list();
        const waiting = list.some(({ status }) => status === 'waiting');
        const running = list.some(({ status }) => !['waiting', 'done', 'failed'].includes(status));
        if (work && waiting && !running) defer(work);
        return reply(200, { jobs: list });
    });
}

/**
 * `POST /api/jobs/seen` with `{"ids": [1, 2]}`: records that the owner saw that these jobs finished,
 * so that no device counts them as new.
 */
export async function seeJobs(request: Request, api: LoadApi): Promise<Response> {
    const refused = refuse(request, api.config, true);
    if (refused) return refused;
    let ids: unknown;
    try {
        ids = ((await request.json()) as { ids?: unknown } | null)?.ids;
    } catch {
        ids = null;
    }
    const isId = (id: unknown) => Number.isInteger(id) && (id as number) > 0 && (id as number) <= MAX_ID;
    if (!Array.isArray(ids) || !ids.length || ids.length > LIST_LIMIT || !ids.every(isId)) {
        return reply(400, { error: 'Send JSON like {"ids": [1, 2]}.' });
    }
    return answer('Marking the loads as seen', api, async () => {
        await api.connect().jobs.see(ids as number[]);
        return reply(200, {});
    });
}

/** `GET /api/publications`: the loaded publications, in the order of their numbers. */
export async function listPublications(request: Request, api: LoadApi): Promise<Response> {
    const refused = refuse(request, api.config, false);
    if (refused) return refused;
    return answer('Listing the publications', api, async () =>
        reply(200, { publications: await api.connect().publications() })
    );
}

/** `DELETE /api/publications/<number>`: removes the publication's passages. */
export async function removePublication(request: Request, number: string, api: LoadApi): Promise<Response> {
    const refused = refuse(request, api.config, true);
    if (refused) return refused;
    if (!api.catalog.some((source) => source.number === number)) return reply(404, { error: NOT_LISTED });
    return answer('Removing a publication', api, async () => {
        const { busy, removed } = await api.connect().jobs.remove(number);
        if (busy) return reply(409, { error: 'That publication is waiting or being loaded. Try again after.' });
        return reply(200, { removed });
    });
}

/** The reply that refuses anyone but the owner, or null to go on. */
function refuse(request: Request, config: AuthConfig | null, changes: boolean): Response | null {
    if (!config) return reply(404, { error: 'Not found' });
    if (!readSession(request.headers.get('cookie'), config)) {
        return reply(401, { error: 'Sign in as the owner first.' });
    }
    if (changes && !fromSameOrigin(request.headers)) {
        return reply(403, { error: 'The request has to come from this site.' });
    }
    return null;
}

/** Whether the browser says the request was made by a page of the host that it was sent to. */
function fromSameOrigin(headers: Headers): boolean {
    const origin = headers.get('origin');
    return !!origin && URL.canParse(origin) && new URL(origin).host === headers.get('host');
}

/** What `act` replies, or on an error a plain message. Only the error's code is logged. */
async function answer(what: string, { log = console.error }: LoadApi, act: () => Promise<Response>): Promise<Response> {
    try {
        return await act();
    } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        log(`${what} failed (${typeof code === 'string' ? code : 'no error code'})`);
        // Postgres's code for a table that doesn't exist
        return reply(503, { error: code === '42P01' ? NO_TABLE : UNAVAILABLE });
    }
}

function reply(status: number, body: object): Response {
    return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}
