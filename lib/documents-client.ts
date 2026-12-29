import type { LoadedPublication } from './library.ts';
import type { JobView } from './load-view.ts';

// The requests of the owner's page and notifications. Every failure is a reply, so none of these rejects.

const TIMEOUT_MS = 30_000;

export const SIGNED_OUT_MESSAGE = 'You are signed out.';
export const FAILED_MESSAGE = 'That could not be done right now. Please try again.';
export const UNREACHABLE_MESSAGE = 'No reply arrived. Check your connection and try again.';

/** A loaded publication as `GET /api/publications` sends it. */
export type LoadedView = Omit<LoadedPublication, 'loadedAt'> & { loadedAt: string | null };

export type Reply<T> = { ok: true; value: T } | { ok: false; signedOut: boolean; message: string };

/** The jobs, newest first, and the server's time, by which to say how long they have taken. */
export function readJobs(fetchFn: typeof fetch = fetch): Promise<Reply<{ jobs: JobView[]; now: number }>> {
    return call(fetchFn, '/api/jobs', {}, (body, response) => {
        if (!Array.isArray(body.jobs)) return null;
        const now = Date.parse(response.headers.get('date') ?? '');
        return { jobs: body.jobs as JobView[], now: Number.isNaN(now) ? Date.now() : now };
    });
}

export function readPublications(fetchFn: typeof fetch = fetch): Promise<Reply<LoadedView[]>> {
    return call(fetchFn, '/api/publications', {}, ({ publications }) =>
        Array.isArray(publications) ? (publications as LoadedView[]) : null
    );
}

export function startLoad(number: string, fetchFn: typeof fetch = fetch): Promise<Reply<true>> {
    const init = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ publication: number })
    };
    return call(fetchFn, '/api/jobs', init, () => true as const);
}

export function markSeen(ids: number[], fetchFn: typeof fetch = fetch): Promise<Reply<true>> {
    const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids }) };
    return call(fetchFn, '/api/jobs/seen', init, () => true as const);
}

export function removeLoaded(number: string, fetchFn: typeof fetch = fetch): Promise<Reply<true>> {
    const path = `/api/publications/${encodeURIComponent(number)}`;
    return call(fetchFn, path, { method: 'DELETE' }, () => true as const);
}

/** `read` gives the value of a reply that succeeded, or null when it isn't what was asked for. */
async function call<T>(
    fetchFn: typeof fetch,
    path: string,
    init: RequestInit,
    read: (body: Record<string, unknown>, response: Response) => T | null
): Promise<Reply<T>> {
    let response: Response;
    try {
        response = await fetchFn(path, { ...init, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
        return { ok: false, signedOut: false, message: UNREACHABLE_MESSAGE };
    }
    // The host can reply with a page of its own, which is not JSON
    const body = ((await response.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    if (response.status === 401) return { ok: false, signedOut: true, message: SIGNED_OUT_MESSAGE };
    const value = response.ok ? read(body, response) : null;
    if (value !== null) return { ok: true, value };
    const message = typeof body.error === 'string' && body.error ? body.error : FAILED_MESSAGE;
    return { ok: false, signedOut: false, message };
}
