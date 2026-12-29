import type { Embedder } from './embeddings.ts';
import { ingest, type PassageStore, type Progress, type Source } from './ingest.ts';
import { INTERRUPTED, isLeftWaiting, type Job, type Jobs } from './job-store.ts';

/** The most passages embedded between two records of the progress. */
export const BATCH_PASSAGES = 50;
/**
 * How often a running job says that it is still being worked on, since one step can take longer than
 * a job may go without an update.
 */
export const HEARTBEAT_MS = 30_000;
/**
 * How long after starting another waiting job may still be started, so that it has most of the
 * time the host gives.
 */
export const CLAIM_WINDOW_MS = 60_000;

const NOT_LISTED = 'This publication is not on the list.';

/** What running a job needs. */
export type Loader = {
    jobs: Jobs;
    /** The publications that can be loaded, from catalog.json. */
    catalog: Source[];
    fetch: typeof globalThis.fetch;
    embedder: Embedder;
    store: PassageStore;
    log?: (message: string) => void;
    batchSize?: number;
    heartbeatMs?: number;
    claimWindowMs?: number;
};

/**
 * Loads the publication of a job that was claimed, recording its progress and how it ends. The old
 * passages stay unless all the new ones are stored. This never rejects: a job whose end can't be
 * recorded is left to count as interrupted.
 */
export async function runJob(
    job: Job,
    {
        jobs,
        catalog,
        fetch,
        embedder,
        store,
        log = console.error,
        batchSize = BATCH_PASSAGES,
        heartbeatMs = HEARTBEAT_MS
    }: Loader
): Promise<void> {
    // A missed one does no harm: the next one, or the next step, says the same
    const heartbeat = setInterval(() => void jobs.touch(job.id).catch(() => {}), heartbeatMs);
    try {
        // The address comes from the list, never from what was asked for
        const source = catalog.find(({ number }) => number === job.publication);
        let error: string | null = NOT_LISTED;
        if (source) {
            const [outcome] = await ingest({
                publications: [source],
                fetch,
                load: { embedder: withPlainErrors(embedder), store },
                batchSize,
                progress: (progress) => record(jobs, job.id, progress)
            });
            error = outcome.ok ? null : outcome.error;
        }
        if (error !== null) log(`Load job ${job.id} failed: ${error}`);
        await jobs.finish(job.id, error);
    } catch (error) {
        log(`Load job ${job.id} could not be recorded (${codeOf(error)})`);
    } finally {
        clearInterval(heartbeat);
    }
}

/**
 * Runs the waiting jobs, oldest first, until none is left, one is already running elsewhere, or it
 * is too late to start another. True when it was too late and a job is left waiting, which takes
 * another run. This never rejects.
 */
export async function runWaiting(loader: Loader): Promise<boolean> {
    const { jobs, log = console.error, claimWindowMs = CLAIM_WINDOW_MS } = loader;
    const started = Date.now();
    try {
        do {
            const job = await jobs.claim();
            if (!job) return false;
            await runJob(job, loader);
        } while (Date.now() - started < claimWindowMs);
        return isLeftWaiting(await jobs.list());
    } catch (error) {
        log(`Could not start a load job (${codeOf(error)})`);
        return false;
    }
}

async function record(jobs: Jobs, id: number, { step, done, total }: Progress): Promise<void> {
    let running: boolean;
    try {
        running = await jobs.progress(id, step, done, total);
    } catch (error) {
        throw new Error(`Could not record the progress (${codeOf(error)}).`);
    }
    // It was taken for interrupted, and another job may be running by now
    if (!running) throw new Error(INTERRUPTED);
}

/** The embedder, with errors that carry only a status, whichever model is behind it. */
function withPlainErrors(embedder: Embedder): Embedder {
    return {
        model: embedder.model,
        dimensions: embedder.dimensions,
        embedQuery: (text) => embedder.embedQuery(text),
        async embedDocuments(texts) {
            try {
                return await embedder.embedDocuments(texts);
            } catch (error) {
                const status = (error as { status?: unknown } | null)?.status;
                const reason = typeof status === 'number' ? `status ${status}` : 'no status';
                throw new Error(`Could not embed the passages (${reason}).`);
            }
        }
    };
}

/** Only the code of an error: a database error's message can name the host or the user. */
function codeOf(error: unknown): string {
    const code = (error as { code?: unknown } | null)?.code;
    return typeof code === 'string' ? code : 'no error code';
}
