import type { Answer } from './answer.ts';

/** How long the browser waits for a reply. Longer than the route may take, so its own reply arrives. */
const TIMEOUT_MS = 70_000;

export const LIMIT_MESSAGE = 'The limit on questions has been reached. Please try again later.';
export const ERROR_MESSAGE = 'The question could not be answered right now. Please try again later.';
export const UNREACHABLE_MESSAGE = 'No reply arrived. Check your connection and try again.';

/** What became of a question. */
export type Outcome = Answer | { kind: 'limit' | 'error'; message: string };

/**
 * Sends a question to `POST /api/ask`. Every failure is an outcome, so this never rejects. With
 * `cancel` aborted it ends at once, and its outcome means nothing: whoever cancelled ignores it.
 */
export async function sendQuestion(
    question: string,
    fetchFn: typeof fetch = fetch,
    cancel?: AbortSignal
): Promise<Outcome> {
    // Not `AbortSignal.any`, which browsers from before 2024 may lack
    const stop = new AbortController();
    for (const signal of [AbortSignal.timeout(TIMEOUT_MS), cancel]) {
        signal?.addEventListener('abort', () => stop.abort(), { once: true });
    }
    let response: Response;
    try {
        response = await fetchFn('/api/ask', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ question }),
            signal: stop.signal
        });
    } catch {
        return { kind: 'error', message: UNREACHABLE_MESSAGE };
    }
    // The host can reply with a page of its own, which is not JSON
    const body: unknown = await response.json().catch(() => null);
    const { kind, parts, sources, error } = (body ?? {}) as Record<string, unknown>;
    const message = typeof error === 'string' && error ? error : null;
    if (response.status === 429) return { kind: 'limit', message: message ?? LIMIT_MESSAGE };
    if (response.ok) {
        if (kind === 'no-answer') return { kind };
        if (kind === 'answer' && Array.isArray(parts) && Array.isArray(sources)) return body as Answer;
    }
    return { kind: 'error', message: message ?? ERROR_MESSAGE };
}
