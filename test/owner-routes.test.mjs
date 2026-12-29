// The real routes for loading and removing publications, with sign-in set up. The database is faked,
// and no job is left to run, so nothing leaves the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { GET, POST, maxDuration, runtime } from '../app/api/jobs/route.ts';
import { POST as RUN, maxDuration as runDuration, runtime as runRuntime } from '../app/api/jobs/run/route.ts';
import { POST as SEEN } from '../app/api/jobs/seen/route.ts';
import { DELETE } from '../app/api/publications/[number]/route.ts';
import { readAuthConfig } from '../lib/auth.ts';
import { createSession } from '../lib/session.ts';

Object.assign(process.env, {
    DATABASE_URL: 'postgres://made-up-user:made-up-pass@database.invalid/none',
    VOYAGE_API_KEY: 'made-up-voyage-key',
    GITHUB_CLIENT_ID: 'made-up-client-id',
    GITHUB_CLIENT_SECRET: 'made-up-client-secret',
    SESSION_SECRET: 'made-up-session-secret-of-32-characters-or-more',
    OWNER_GITHUB_ID: '1001'
});
const config = readAuthConfig(process.env);
const owner = `session=${createSession('made-up-owner', config)}`;

const headers = (cookie) => ({ host: 'example.com', origin: 'https://example.com', ...(cookie && { cookie }) });

const ROUTES = [
    (cookie) => GET(new Request('https://example.com/api/jobs', { headers: headers(cookie) })),
    (cookie) =>
        POST(
            new Request('https://example.com/api/jobs', {
                method: 'POST',
                headers: headers(cookie),
                body: '{"publication":"501"}'
            })
        ),
    (cookie) =>
        DELETE(new Request('https://example.com/api/publications/501', { method: 'DELETE', headers: headers(cookie) }), {
            params: Promise.resolve({ number: '501' })
        }),
    (cookie) =>
        SEEN(
            new Request('https://example.com/api/jobs/seen', {
                method: 'POST',
                headers: headers(cookie),
                body: '{"ids":[1]}'
            })
        )
];

test('the jobs route runs on Node, with 300 seconds for the work after a reply', () => {
    assert.equal(runtime, 'nodejs');
    assert.equal(maxDuration, 300);
});

test('the route for a further run has the same time, and is not for a browser', async (t) => {
    assert.equal(runRuntime, 'nodejs');
    assert.equal(runDuration, 300);
    const query = t.mock.method(pg.Pool.prototype, 'query', async () => assert.fail('the database was queried'));
    for (const cookie of [undefined, owner]) {
        const request = new Request('https://example.com/api/jobs/run', { method: 'POST', headers: headers(cookie) });
        assert.equal((await RUN(request)).status, 401);
    }
    assert.equal(query.mock.callCount(), 0);
});

test('every route refuses a visitor and a forged session, without touching the database', async (t) => {
    const query = t.mock.method(pg.Pool.prototype, 'query', async () => assert.fail('the database was queried'));
    const forged = createSession('made-up-owner', { ...config, sessionSecret: 'another-secret-of-32-characters-long' });
    for (const call of ROUTES) {
        for (const cookie of [undefined, 'session=forged', `session=${forged}`]) {
            assert.equal((await call(cookie)).status, 401);
        }
    }
    assert.equal(query.mock.callCount(), 0);
});

test('before db:setup has run, the owner is told to run it', async (t) => {
    const log = t.mock.method(console, 'error', () => {});
    t.mock.method(pg.Pool.prototype, 'query', async () => {
        throw Object.assign(new Error('relation "load_jobs" does not exist'), { code: '42P01' });
    });
    for (const call of ROUTES) {
        const response = await call(owner);
        assert.equal(response.status, 503);
        assert.match((await response.json()).error, /npm run db:setup/);
    }
    assert.ok(log.mock.calls.every(({ arguments: [message] }) => message.endsWith('failed (42P01)')));
});

test('the owner gets the list', async (t) => {
    t.mock.method(pg.Pool.prototype, 'query', async () => ({ rows: [] }));
    const response = await ROUTES[0](owner);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { jobs: [] });
});
