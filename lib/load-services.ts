import pg from 'pg';
import catalog from '../catalog.json' with { type: 'json' };
import { createJobs } from './job-store.ts';
import type { LoadServices } from './load-api.ts';
import { runWaiting } from './load-job.ts';
import { replacePublication } from './store.ts';
import { createVoyageEmbedder } from './voyage.ts';

// The real clients of the owner's routes, made from the environment.

const CONNECT_TIMEOUT_MS = 10_000;
const QUERY_TIMEOUT_MS = 30_000;
/** For one attempt. No one is waiting for a job, so the usual retries are kept. */
const EMBEDDING_TIMEOUT_MS = 30_000;

/** Made on the first request, so that the build needs no keys. */
let services: LoadServices | undefined;

export function connectLoads(): LoadServices {
    if (services) return services;
    const { DATABASE_URL, VOYAGE_API_KEY } = process.env;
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
    const jobs = createJobs(db);
    const embedder =
        VOYAGE_API_KEY &&
        createVoyageEmbedder(VOYAGE_API_KEY, (url, init) =>
            fetch(url, { ...init, signal: AbortSignal.timeout(EMBEDDING_TIMEOUT_MS) })
        );
    services = {
        jobs,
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
