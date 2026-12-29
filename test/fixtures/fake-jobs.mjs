// The load jobs kept in memory, behaving as lib/job-store.ts and the indexes of db/schema.sql do,
// with a clock that the test moves. No database is used.
import { INTERRUPTED, STALE_SECONDS } from '../../lib/job-store.ts';

const RUNNING = ['downloading', 'splitting', 'embedding', 'storing'];
const UNFINISHED = ['waiting', ...RUNNING];

export function fakeJobs() {
    const rows = [];
    /** Every change of a job's status or counts, as "501 embedding 2/5". */
    const history = [];
    const jobs = {
        rows,
        history,
        time: Date.UTC(2026, 0, 1),
        touches: 0,
        async create(publication) {
            expire();
            let row = rows.find((job) => job.publication === publication && UNFINISHED.includes(job.status));
            if (!row) {
                const now = new Date(jobs.time);
                row = { id: rows.length + 1, publication, status: 'waiting', done: 0, total: 0, error: null };
                Object.assign(row, { createdAt: now, updatedAt: now, finishedAt: null, seen: false });
                rows.push(row);
            }
            return { ...row };
        },
        async list() {
            expire();
            return rows.map((row) => ({ ...row })).reverse();
        },
        async claim() {
            expire();
            const next = rows.find(({ status }) => status === 'waiting');
            if (!next || rows.some(({ status }) => RUNNING.includes(status))) return null;
            change(next, { status: 'downloading' });
            return { ...next };
        },
        async progress(id, status, done, total) {
            const row = running(id);
            if (row) change(row, { status, done, total });
            return !!row;
        },
        async touch(id) {
            const row = running(id);
            if (!row) return;
            jobs.touches++;
            row.updatedAt = new Date(jobs.time);
        },
        async finish(id, error) {
            const row = running(id);
            if (row) change(row, { status: error === null ? 'done' : 'failed', error, finishedAt: new Date(jobs.time) });
        },
        async see(ids) {
            for (const row of rows) {
                if (ids.includes(row.id) && !UNFINISHED.includes(row.status)) row.seen = true;
            }
        },
        async remove(publication) {
            expire();
            const busy = rows.some((job) => job.publication === publication && UNFINISHED.includes(job.status));
            return { busy, removed: busy ? 0 : 3 };
        }
    };
    const running = (id) => rows.find((row) => row.id === id && RUNNING.includes(row.status));
    const change = (row, changes) => {
        Object.assign(row, changes, { updatedAt: new Date(jobs.time) });
        history.push(`${row.publication} ${row.status} ${row.done}/${row.total}`);
    };
    const expire = () => {
        for (const row of rows) {
            if (RUNNING.includes(row.status) && jobs.time - row.updatedAt > STALE_SECONDS * 1000) {
                change(row, { status: 'failed', error: INTERRUPTED, finishedAt: new Date(jobs.time) });
            }
        }
    };
    return jobs;
}
