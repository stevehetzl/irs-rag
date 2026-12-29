import type { Queryable } from './store.ts';

// The load jobs in the database. That only one runs at a time, and that a publication has only one
// unfinished job, is held by the indexes of db/schema.sql, so it is true across servers.

export type JobStatus = 'waiting' | 'downloading' | 'splitting' | 'embedding' | 'storing' | 'done' | 'failed';
/** The statuses of the one job that is being worked on. */
export type RunningStatus = 'downloading' | 'splitting' | 'embedding' | 'storing';

export type Job = {
    id: number;
    /** The publication's number. */
    publication: string;
    status: JobStatus;
    /** Passages embedded so far, and in all. Both are 0 until the publication is split. */
    done: number;
    total: number;
    /** Why it failed, or null. */
    error: string | null;
    createdAt: Date;
    updatedAt: Date;
    finishedAt: Date | null;
    /** Whether the owner has seen that it finished. */
    seen: boolean;
};

/** A running job with no update for this long counts as failed. */
export const STALE_SECONDS = 2 * 60;
export const INTERRUPTED = 'The load was interrupted. Start it again.';
/** The most jobs that are listed. */
export const LIST_LIMIT = 100;

/** Whether a job waits while none runs, so that it stays so unless a run is started for it. */
export function isLeftWaiting(list: Job[]): boolean {
    const waiting = list.some(({ status }) => status === 'waiting');
    return waiting && !list.some(({ status }) => !['waiting', 'done', 'failed'].includes(status));
}

/** What running and managing jobs needs of where they are kept, so that tests can pass a fake. */
export interface Jobs {
    /** A new waiting job, or the publication's unfinished one if it has one. */
    create(publication: string): Promise<Job>;
    /** The newest jobs first. */
    list(): Promise<Job[]>;
    /** Starts the oldest waiting job, or gives null when none waits or one is already running. */
    claim(): Promise<Job | null>;
    /** Records where a running job is. False when it is no longer running, so must not go on. */
    progress(id: number, status: RunningStatus, done: number, total: number): Promise<boolean>;
    /** Says that a running job is still being worked on. */
    touch(id: number): Promise<void>;
    /** Ends a running job: done with no error, else failed with it. */
    finish(id: number, error: string | null): Promise<void>;
    /** Records that the owner has seen that these jobs finished. An unfinished one is left as it is. */
    see(ids: number[]): Promise<void>;
    /** Removes a publication's passages, unless it has an unfinished job. */
    remove(publication: string): Promise<{ busy: boolean; removed: number }>;
}

const RUNNING = `('downloading', 'splitting', 'embedding', 'storing')`;

// Only running jobs: a waiting one has no updates while the jobs before it run
const EXPIRE = `UPDATE load_jobs SET status = 'failed', error = $1, updated_at = now(), finished_at = now()
    WHERE status IN ${RUNNING} AND updated_at < now() - make_interval(secs => $2)`;

// The update on a conflict changes nothing. It is there so that the unfinished job is returned.
const CREATE = `INSERT INTO load_jobs (publication) VALUES ($1)
    ON CONFLICT (publication) WHERE status NOT IN ('done', 'failed')
    DO UPDATE SET publication = EXCLUDED.publication
    RETURNING *`;

const LIST = `SELECT * FROM load_jobs ORDER BY id DESC LIMIT $1`;

const CLAIM = `UPDATE load_jobs SET status = 'downloading', updated_at = now()
    WHERE id = (SELECT id FROM load_jobs WHERE status = 'waiting' ORDER BY id LIMIT 1)
        AND status = 'waiting'
        AND NOT EXISTS (SELECT 1 FROM load_jobs WHERE status IN ${RUNNING})
    RETURNING *`;

const PROGRESS = `UPDATE load_jobs SET status = $2, passages_done = $3, passages_total = $4, updated_at = now()
    WHERE id = $1 AND status IN ${RUNNING}
    RETURNING id`;

const TOUCH = `UPDATE load_jobs SET updated_at = now() WHERE id = $1 AND status IN ${RUNNING}`;

const FINISH = `UPDATE load_jobs SET status = $2, error = $3, updated_at = now(), finished_at = now()
    WHERE id = $1 AND status IN ${RUNNING}`;

const SEE = `UPDATE load_jobs SET seen = true WHERE id = ANY($1::int[]) AND status IN ('done', 'failed')`;

const REMOVE = `WITH active AS (
    SELECT 1 FROM load_jobs WHERE publication = $1 AND status NOT IN ('done', 'failed')
), removed AS (
    DELETE FROM passages WHERE publication = $1 AND NOT EXISTS (SELECT 1 FROM active) RETURNING 1
)
SELECT EXISTS (SELECT 1 FROM active) AS busy, (SELECT count(*)::int FROM removed) AS removed`;

type Row = {
    id: number;
    publication: string;
    status: JobStatus;
    passages_done: number;
    passages_total: number;
    error: string | null;
    created_at: Date;
    updated_at: Date;
    finished_at: Date | null;
    seen: boolean;
};

export function createJobs(db: Queryable): Jobs {
    // Run before anything that depends on which jobs are unfinished
    const expire = () => db.query(EXPIRE, [INTERRUPTED, STALE_SECONDS]);

    return {
        async create(publication) {
            await expire();
            const { rows } = await db.query(CREATE, [publication]);
            return toJob(rows[0] as Row);
        },
        async list() {
            await expire();
            const { rows } = await db.query(LIST, [LIST_LIMIT]);
            return (rows as Row[]).map(toJob);
        },
        async claim() {
            await expire();
            try {
                const { rows } = await db.query(CLAIM);
                return rows.length ? toJob(rows[0] as Row) : null;
            } catch (error) {
                // Another claim got there first, and load_jobs_one_running refused this one
                if ((error as { code?: unknown } | null)?.code === '23505') return null;
                throw error;
            }
        },
        async progress(id, status, done, total) {
            const { rows } = await db.query(PROGRESS, [id, status, done, total]);
            return rows.length > 0;
        },
        async touch(id) {
            await db.query(TOUCH, [id]);
        },
        async finish(id, error) {
            await db.query(FINISH, [id, error === null ? 'done' : 'failed', error]);
        },
        async see(ids) {
            await db.query(SEE, [ids]);
        },
        async remove(publication) {
            await expire();
            const { rows } = await db.query(REMOVE, [publication]);
            return rows[0] as { busy: boolean; removed: number };
        }
    };
}

function toJob(row: Row): Job {
    return {
        id: row.id,
        publication: row.publication,
        status: row.status,
        done: row.passages_done,
        total: row.passages_total,
        error: row.error,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        finishedAt: row.finished_at,
        seen: row.seen
    };
}
