// The real route, with sign-in set up. The database and `fetch` are faked, so nothing leaves the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { POST } from '../app/api/ask/route.ts';
import { createSession } from '../lib/session.ts';
import { readAuthConfig } from '../lib/auth.ts';

Object.assign(process.env, {
    ANTHROPIC_API_KEY: 'made-up-anthropic-key',
    VOYAGE_API_KEY: 'made-up-voyage-key',
    DATABASE_URL: 'postgres://nobody@database.invalid/none',
    RATE_LIMIT_SECRET: 'made-up-rate-limit-secret',
    GITHUB_CLIENT_ID: 'made-up-client-id',
    GITHUB_CLIENT_SECRET: 'made-up-client-secret',
    SESSION_SECRET: 'made-up-session-secret-of-32-characters-or-more',
    OWNER_GITHUB_ID: '1001'
});
const config = readAuthConfig(process.env);

/**
 * Asks through the route with that cookie, while every visitor is over their limit. No passages are
 * found, so a question that gets through has no answer and Claude is not asked.
 */
async function askWith(t, cookie) {
    const queries = [];
    t.mock.method(pg.Pool.prototype, 'query', async (text) => {
        queries.push(text);
        return { rows: text.includes('INSERT INTO question_counts') ? [{ visitor_ok: false, site_ok: false }] : [] };
    });
    t.mock.method(globalThis, 'fetch', async (url) => {
        assert.equal(url, 'https://api.voyageai.com/v1/embeddings');
        return Response.json({ data: [{ index: 0, embedding: new Array(1024).fill(0) }] });
    });
    const response = await POST(
        new Request('http://localhost/api/ask', {
            method: 'POST',
            headers: cookie ? { cookie } : {},
            body: '{"question":"Must I file?"}'
        })
    );
    const counted = queries.filter((text) => text.includes('question_counts'));
    return { status: response.status, body: await response.json(), counted };
}

test('the owner’s question is not counted or refused', async (t) => {
    const { status, body, counted } = await askWith(t, `session=${createSession('made-up-owner', config)}`);

    assert.equal(status, 200);
    assert.deepEqual(body, { kind: 'no-answer' });
    assert.deepEqual(counted, []);
});

test('a visitor’s question is counted and refused, also with a forged or expired cookie', async (t) => {
    const otherKey = { ...config, sessionSecret: 'another-secret-of-32-characters-or-more' };
    const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
    const cookies = [
        undefined,
        'session=forged',
        `session=${createSession('made-up-owner', otherKey)}`,
        `session=${createSession('made-up-owner', config, eightDaysAgo)}`,
        `session=${createSession('made-up-owner', { ...config, ownerId: 2002 })}`
    ];
    for (const cookie of cookies) {
        const { status, counted } = await askWith(t, cookie);
        assert.equal(status, 429);
        assert.equal(counted.length, 2);
        t.mock.restoreAll();
    }
});

test('with a variable missing, the owner’s cookie counts for nothing', async (t) => {
    const session = createSession('made-up-owner', config);
    delete process.env.GITHUB_CLIENT_SECRET;
    const { status, counted } = await askWith(t, `session=${session}`);

    assert.equal(status, 429);
    assert.equal(counted.length, 2);
});
