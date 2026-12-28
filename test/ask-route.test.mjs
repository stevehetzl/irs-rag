import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POST, maxDuration, runtime } from '../app/api/ask/route.ts';

// With none set, nothing here can reach a service
for (const name of ['ANTHROPIC_API_KEY', 'VOYAGE_API_KEY', 'DATABASE_URL', 'RATE_LIMIT_SECRET']) {
    delete process.env[name];
}

const post = (body) => POST(new Request('http://localhost/api/ask', { method: 'POST', body }));

test('the route runs on Node for at most 60 seconds', () => {
    assert.equal(runtime, 'nodejs');
    assert.equal(maxDuration, 60);
});

test('a bad request is refused as JSON, with no variables set', async () => {
    for (const [body, status] of [['nonsense', 400], ['{"question":"ab"}', 400], ['x'.repeat(10_000), 413]]) {
        const response = await post(body);
        assert.equal(response.status, status);
        assert.equal(typeof (await response.json()).error, 'string');
    }
});

test('a question with no variables set is a 503', async (t) => {
    const log = t.mock.method(console, 'error', () => {});
    const response = await post('{"question":"Must I file?"}');

    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
        error: 'The question could not be answered right now. Please try again later.'
    });
    assert.deepEqual(
        log.mock.calls.map((call) => call.arguments),
        [['Ask failed at the setup step (status none)']]
    );
});
