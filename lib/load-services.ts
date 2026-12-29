import pg from 'pg';
import catalog from '../catalog.json' with { type: 'json' };
import { createJobs } from './job-store.ts';
import { listLoaded, type LoadedPublication } from './library.ts';
import type { LoadServices } from './load-api.ts';
import { runWaiting } from './load-job.ts';
import { replacePublication } from './store.ts';
import { createVoyageEmbedder } from './voyage.ts';

// The real clients of the owner's routes and of the home page's list, made from the environment.

const CONNECT_TIMEOUT_MS = 10_000;
const QUERY_TIMEOUT_MS = 30_000;
/** For one attempt. No one is waiting for a job, so the usual retries are kept. */
const EMBEDDING_TIMEOUT_MS = 30_000;

/** Made on first use, so that the build needs no keys. */
let pool: pg.Pool | undefined;
let services: LoadServices | undefined;

function database(): pg.Pool {
    if (pool) return pool;
    const { DATABASE_URL } = process.env;
    if (!DATABASE_URL) throw new Error('DATABASE_URL is not set');
    // More than one, as a job says it is alive while its passages are being stored
    const db = new pg.Pool({
        connectionString: DATABASE_URL,
        max: 3,
        connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
        query_timeout: QUERY_TIMEOUT_MS
    });
    // Unhandled, an idle connection's error would end the process and print the whole error
    db.on('error', () => {});
    // A checked-out client needs its own: the pool's covers only idle ones
    db.on('connect', (client) => client.on('error', () => {}));
    pool = db;
    return db;
}

/** What reads the loaded publications, or null with no database set up. */
export function connectLibrary(): (() => Promise<LoadedPublication[]>) | null {
    // Async, so that a connection string that can't be read is a failed read and not a thrown error
    return process.env.DATABASE_URL ? async () => listLoaded(database()) : null;
}

export function connectLoads(): LoadServices {
    if (services) return services;
    const db = database();
    const jobs = createJobs(db);
    const { VOYAGE_API_KEY } = process.env;
    const embedder =
        VOYAGE_API_KEY &&
        createVoyageEmbedder(VOYAGE_API_KEY, (url, init) =>
            fetch(url, { ...init, signal: AbortSignal.timeout(EMBEDDING_TIMEOUT_MS) })
        );
    services = {
        jobs,
        publications: () => listLoaded(db),
        work: embedder
            ? () =>
                  runWaiting({
                      jobs,
                      catalog,
                      fetch,
                      embedder,
                      store: {
                          replacePublication: (passages, embeddings, model) =>
                              replacePublication(db, passages, embeddings, model)
                      }
                  })
            : null
    };
    return services;
}
