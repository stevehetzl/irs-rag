import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ERROR_MESSAGE, LIMIT_MESSAGE, UNREACHABLE_MESSAGE, sendQuestion } from '../lib/ask-client.ts';

const reply = (status, body) => async () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const answer = { kind: 'answer', parts: [{ text: 'You must file.', passageIds: ['a'] }], sources: [{ id: 'a' }] };

test('the question is posted to the API as JSON', async () => {
    let sent;
    await sendQuestion('Must I file?', async (url, init) => {
        sent = { url, ...init };
        return new Response('{"kind":"no-answer"}');
    });
    assert.equal(sent.url, '/api/ask');
    assert.equal(sent.method, 'POST');
    assert.deepEqual(JSON.parse(sent.body), { question: 'Must I file?' });
});

test('an answer and no answer are passed on', async () => {
    assert.deepEqual(await sendQuestion('Must I file?', reply(200, answer)), answer);
    assert.deepEqual(await sendQuestion('Must I file?', reply(200, { kind: 'no-answer' })), { kind: 'no-answer' });
});

test("a reached limit and an error carry the server's message", async () => {
    assert.deepEqual(await sendQuestion('Must I file?', reply(429, { error: 'Ten an hour.' })), {
        kind: 'limit',
        message: 'Ten an hour.'
    });
    for (const status of [400, 413, 503]) {
        assert.deepEqual(await sendQuestion('Must I file?', reply(status, { error: 'Made-up reason.' })), {
            kind: 'error',
            message: 'Made-up reason.'
        });
    }
});

test('a reply that is not what the API sends still says what happened', async () => {
    assert.deepEqual(await sendQuestion('Must I file?', reply(429, '<html>')), {
        kind: 'limit',
        message: LIMIT_MESSAGE
    });
    const cases = [[504, '<html>'], [500, {}], [500, answer], [200, 'null'], [200, {}], [200, { kind: 'answer' }]];
    for (const [status, body] of cases) {
        assert.deepEqual(await sendQuestion('Must I file?', reply(status, body)), {
            kind: 'error',
            message: ERROR_MESSAGE
        });
    }
});

test('a request that gets no reply is an error', async () => {
    const offline = async () => {
        throw new TypeError('fetch failed');
    };
    assert.deepEqual(await sendQuestion('Must I file?', offline), { kind: 'error', message: UNREACHABLE_MESSAGE });
});

test('cancelling ends the request without rejecting', async () => {
    const cancel = new AbortController();
    let signal;
    const pending = sendQuestion(
        'Must I file?',
        (url, init) => {
            signal = init.signal;
            return new Promise((resolve, reject) => {
                signal.addEventListener('abort', () => reject(signal.reason));
            });
        },
        cancel.signal
    );
    assert.equal(signal.aborted, false);
    cancel.abort();
    assert.equal((await pending).kind, 'error');
    assert.equal(signal.aborted, true);
});
