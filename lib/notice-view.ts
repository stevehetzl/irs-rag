import { isActive, latestJobs, timeTaken, type JobView } from './load-view.ts';

// What the bell, the drawer and the short messages show of the jobs. Nothing here uses the network.

/** How long between readings while a job is waiting or running. */
export const BUSY_POLL_MS = 2000;
/** How long between readings while the drawer is open and no job is unfinished. */
export const OPEN_POLL_MS = 10_000;
/** How long between readings otherwise. Another tab or device can start a load. */
export const IDLE_POLL_MS = 60_000;

/** How long after the last reading the jobs are read again. */
export function pollDelay(jobs: JobView[], open: boolean): number {
    if (jobs.some(isActive)) return BUSY_POLL_MS;
    return open ? OPEN_POLL_MS : IDLE_POLL_MS;
}

/** The finished jobs not seen yet, but those in `marked`, which were seen since they were read. */
export function unseenIds(jobs: JobView[], marked: ReadonlySet<number> = new Set()): number[] {
    return jobs.filter((job) => !isActive(job) && !job.seen && !marked.has(job.id)).map(({ id }) => id);
}

/** What a screen reader calls the bell, with the number it shows. */
export function bellLabel(count: number): string {
    if (!count) return 'Notifications';
    return `Notifications, ${count} new`;
}

/**
 * The jobs in the drawer's order: the running one, then the waiting ones in their turn, then the
 * finished ones, the latest to finish first.
 */
export function drawerJobs(jobs: JobView[]): JobView[] {
    const rank = (job: JobView) => (!isActive(job) ? 2 : job.status === 'waiting' ? 1 : 0);
    const finished = ({ finishedAt }: JobView) => (finishedAt ? Date.parse(finishedAt) : 0);
    return [...jobs].sort((a, b) => {
        if (rank(a) !== rank(b)) return rank(a) - rank(b);
        if (rank(a) < 2) return a.id - b.id;
        return finished(b) - finished(a) || b.id - a.id;
    });
}

/** The jobs that finished between two readings. None on the first reading. */
export function newlyFinished(before: JobView[] | null, after: JobView[]): JobView[] {
    if (!before) return [];
    const finished = new Set(before.filter((job) => !isActive(job)).map(({ id }) => id));
    // Also a job that was made and finished between the two
    return after.filter((job) => !isActive(job) && !finished.has(job.id));
}

/** What happened to a finished job, as "Loaded 841 passages in 24 s", or why it failed. */
export function outcomeOf(job: JobView): string {
    if (job.status === 'failed') return job.error || 'The load failed.';
    const passages = `${job.total.toLocaleString('en-US')} ${job.total === 1 ? 'passage' : 'passages'}`;
    // The time is only used for a job without an end, which a finished one is not
    return `Loaded ${passages} in ${timeTaken(job, 0)}`;
}

/** The short message about a job that finished. */
export function toastText(job: JobView): string {
    const name = `Publication ${job.publication}`;
    return job.status === 'failed' ? `${name} failed to load. ${outcomeOf(job)}` : `${name}: ${outcomeOf(job)}`;
}

/** How long ago a time was, as "just now", "5 min ago", "3 h ago" or "2 days ago". */
export function agoLabel(time: string, now: number): string {
    const minutes = Math.floor((now - Date.parse(time)) / 60_000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} h ago`;
    const days = Math.floor(hours / 24);
    return days === 1 ? '1 day ago' : `${days} days ago`;
}

/** Whether to offer to try a job again: it failed, and its publication has no newer job. */
export function canRetry(job: JobView, jobs: JobView[]): boolean {
    if (job.status !== 'failed') return false;
    const newestFirst = [...jobs].sort((a, b) => b.id - a.id);
    return latestJobs(newestFirst).some(({ id }) => id === job.id);
}
