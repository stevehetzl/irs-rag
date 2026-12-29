import type { Job, JobStatus } from './job-store.ts';

// What the owner's page shows of the jobs and the catalog. Nothing here uses the network.

/** A job as `GET /api/jobs` sends it, with its times as text. */
export type JobView = Pick<Job, 'id' | 'publication' | 'status' | 'done' | 'total' | 'error'> & {
    createdAt: string;
    finishedAt: string | null;
    seen: boolean;
};

const STAGES = [
    { status: 'downloading', name: 'Download' },
    { status: 'splitting', name: 'Split' },
    { status: 'embedding', name: 'Embed' },
    { status: 'storing', name: 'Store' }
] as const;

export type Stage = { name: string; state: 'done' | 'current' | 'todo' };

/** The four stages of an unfinished load. While it waits for its turn, none has started. */
export function stagesOf(status: JobStatus): Stage[] {
    const current = STAGES.findIndex((stage) => stage.status === status);
    return STAGES.map(({ name }, index) => ({
        name,
        state: index < current ? 'done' : index === current ? 'current' : 'todo'
    }));
}

/** Whether the job is waiting or running. */
export function isActive({ status }: Pick<JobView, 'status'>): boolean {
    return status !== 'done' && status !== 'failed';
}

/** The newest job of each publication, from a list that has the newest first. */
export function latestJobs(jobs: JobView[]): JobView[] {
    const latest = new Map<string, JobView>();
    for (const job of jobs) if (!latest.has(job.publication)) latest.set(job.publication, job);
    return [...latest.values()];
}

/**
 * The jobs the page shows: the unfinished ones, and the failed ones whose publication was not loaded
 * since. The one that is running comes first, then the waiting ones in their order, then the failed.
 */
export function shownJobs(jobs: JobView[], loaded: { number: string; loadedAt: string | null }[]): JobView[] {
    const rank = ({ status }: JobView) => (status === 'failed' ? 2 : status === 'waiting' ? 1 : 0);
    return latestJobs(jobs)
        .filter((job) => {
            if (isActive(job)) return true;
            if (job.status !== 'failed') return false;
            const loadedAt = loaded.find(({ number }) => number === job.publication)?.loadedAt;
            return !loadedAt || !job.finishedAt || Date.parse(loadedAt) < Date.parse(job.finishedAt);
        })
        .sort((a, b) => rank(a) - rank(b) || a.id - b.id);
}

/**
 * What puts the loaded publications back to the original ones: the others to remove, and the missing
 * ones to load. An original one that is loaded stays as it is.
 */
export function resetPlan(loaded: { number: string }[], originals: string[]): { remove: string[]; load: string[] } {
    const numbers = loaded.map(({ number }) => number);
    return {
        remove: numbers.filter((number) => !originals.includes(number)),
        load: originals.filter((number) => !numbers.includes(number))
    };
}

/** What a reset is about to do, as "This removes 505 and 970, then loads 17." */
export function resetSummary({ remove, load }: { remove: string[]; load: string[] }): string {
    const names = new Intl.ListFormat('en-US');
    const steps = [];
    if (remove.length) steps.push(`removes ${names.format(remove)}`);
    if (load.length) steps.push(`loads ${names.format(load)}`);
    return `This ${steps.join(', then ')}.`;
}

/** The embedding's progress bar, or null when the job has recorded no count to show. */
export function barOf({ status, done, total }: JobView): { done: number; total: number; label: string } | null {
    if ((status !== 'embedding' && status !== 'storing') || total <= 0) return null;
    const count = (value: number) => value.toLocaleString('en-US');
    return { done, total, label: `${count(done)} of ${count(total)} passages` };
}

/** The time since the load was asked for, as "8 s" or "2 min 5 s". `now` is in milliseconds. */
export function timeTaken({ createdAt, finishedAt }: JobView, now: number): string {
    const end = finishedAt ? Date.parse(finishedAt) : now;
    const seconds = Math.max(0, Math.floor((end - Date.parse(createdAt)) / 1000));
    const minutes = Math.floor(seconds / 60);
    return minutes ? `${minutes} min ${seconds % 60} s` : `${seconds} s`;
}

const SAID: Record<JobStatus, string> = {
    waiting: 'is waiting for its turn',
    downloading: 'is downloading',
    splitting: 'is being split',
    embedding: 'is being embedded',
    storing: 'is being stored',
    done: 'is loaded',
    failed: 'failed to load'
};

/**
 * What a screen reader is told between two readings of the jobs: each job that is new or at another
 * stage, without its counts. Empty when nothing changed, or on the first reading.
 */
export function announcement(before: JobView[] | null, after: JobView[]): string {
    if (!before) return '';
    const known = new Map(before.map(({ id, status }) => [id, status]));
    return latestJobs(after)
        .filter(({ id, status }) => known.get(id) !== status)
        .map(({ publication, status }) => `Publication ${publication} ${SAID[status]}.`)
        .join(' ');
}

/**
 * The publications whose number or title has what was typed. A number also matches without its
 * hyphen or after "Publication", and a title matches when it has every word.
 */
export function filterCatalog<T extends { number: string; title: string }>(list: T[], query: string): T[] {
    const text = query.trim().toLowerCase();
    if (!text) return list;
    const plain = (value: string) => value.toLowerCase().replace(/[\s-]/g, '');
    const number = plain(text.replace(/^(publication|pub\.?)(?=\s|\d|$)/, ''));
    const words = text.split(/\s+/);
    return list.filter(
        (entry) =>
            (number !== '' && plain(entry.number).startsWith(number)) ||
            words.every((word) => entry.title.toLowerCase().includes(word))
    );
}
