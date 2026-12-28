/** What the page knows of who is using it: the owner's login, or null for a visitor. */
export type Me = { login: string | null };

/**
 * Asks `GET /api/me`. Null when there is nothing to show: sign-in is not set up, or no answer came.
 * This never rejects.
 */
export async function readMe(fetchFn: typeof fetch = fetch): Promise<Me | null> {
    try {
        const response = await fetchFn('/api/me', { cache: 'no-store' });
        if (!response.ok) return null;
        const { login } = (await response.json()) as { login?: unknown };
        return { login: typeof login === 'string' && login ? login : null };
    } catch {
        return null;
    }
}
