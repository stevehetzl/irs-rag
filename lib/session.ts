import { createHmac, timingSafeEqual } from 'node:crypto';

// The owner's session is a signed cookie, so nothing about it is stored. It holds the GitHub id and
// login and when it ends, as `<base64url of the JSON>.<HMAC-SHA256 of that>`.

export const SESSION_COOKIE = 'session';
export const SESSION_SECONDS = 7 * 24 * 60 * 60;

/** What checking a session needs: the signing key, and the GitHub id of the only account let in. */
export type SessionKey = { sessionSecret: string; ownerId: number };

/** The value of the session cookie for the owner, ending `SESSION_SECONDS` from `now`. */
export function createSession(login: string, key: SessionKey, now: number = Date.now()): string {
    const session = { id: key.ownerId, login, expires: now + SESSION_SECONDS * 1000 };
    const payload = Buffer.from(JSON.stringify(session)).toString('base64url');
    return `${payload}.${sign(payload, key.sessionSecret)}`;
}

/**
 * The signed-in owner of a request's `Cookie` header, or null unless it holds a session that is
 * signed with the key, has not ended and is for the owner's id.
 */
export function readSession(
    cookieHeader: string | null,
    key: SessionKey,
    now: number = Date.now()
): { login: string } | null {
    const [payload, signature, ...rest] = (readCookie(cookieHeader, SESSION_COOKIE) ?? '').split('.');
    if (!payload || !signature || rest.length || !sameText(signature, sign(payload, key.sessionSecret))) return null;
    try {
        const { id, login, expires } = JSON.parse(Buffer.from(payload, 'base64url').toString()) ?? {};
        if (id !== key.ownerId || typeof login !== 'string' || typeof expires !== 'number' || !(now < expires)) {
            return null;
        }
        return { login };
    } catch {
        return null;
    }
}

/** How long a token that asks for a run of the load jobs is good for. */
export const RUN_TOKEN_SECONDS = 60;

/**
 * A token by which the app asks itself for a run of the load jobs, as `<when it ends>.<HMAC-SHA256>`.
 * It is signed with the sessions' key but is no session, and a session is not one.
 */
export function createRunToken(key: SessionKey, now: number = Date.now()): string {
    const expires = now + RUN_TOKEN_SECONDS * 1000;
    return `${expires}.${signRun(String(expires), key)}`;
}

/** Whether a string is a run token that is signed with the key and has not ended. */
export function isRunToken(token: string, key: SessionKey, now: number = Date.now()): boolean {
    const [expires, signature, ...rest] = token.split('.');
    if (!expires || !signature || rest.length || !sameText(signature, signRun(expires, key))) return false;
    return now < Number(expires);
}

/** The value of the first cookie of that name in a `Cookie` header, or null. */
export function readCookie(header: string | null, name: string): string | null {
    for (const part of header?.split(';') ?? []) {
        const [key, ...value] = part.split('=');
        if (key.trim() === name) return value.join('=').trim();
    }
    return null;
}

/** A `Set-Cookie` header's value. A `maxAge` of 0 removes the cookie. */
export function setCookie(
    name: string,
    value: string,
    { path, maxAge, secure }: { path: string; maxAge: number; secure: boolean }
): string {
    const cookie = `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax`;
    return secure ? `${cookie}; Secure` : cookie;
}

/** Whether two strings are the same, in a time that doesn't tell where they differ. */
export function sameText(a: string, b: string): boolean {
    const [left, right] = [Buffer.from(a), Buffer.from(b)];
    return left.length === right.length && timingSafeEqual(left, right);
}

/** The colon keeps this apart from a session's signature, as base64url has none. */
function signRun(expires: string, key: SessionKey): string {
    return sign(`run-jobs:${expires}`, key.sessionSecret);
}

function sign(payload: string, secret: string): string {
    return createHmac('sha256', secret).update(payload).digest('base64url');
}
