import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import {
    MAX_BATCH_CHARACTERS,
    MAX_BATCH_TEXTS,
    MAX_RETRIES,
    createVoyageEmbedder
} from '../lib/voyage.ts';

const KEY = 'made-up-key-123';

/** A vector that says which text it was made from. */
const vectorFor = (text) => [Number.parseInt(text, 10), ...new Array(1023).fill(0)];

const reply = (data) => new Response(JSON.stringify({ object: 'list', data }), { status: 200 });

const embeddings = (input) => input.map((text, index) => ({ object: 'embedding', index, embedding: vectorFor(text) }));

/** A fake of Voyage. Each of `answers` takes one request's place, in turn, before it answers properly. */
function fake(...answers) {
    const requests = [];
    const waits = [];
    const fetch = async (url, init) => {
        const body = JSON.parse(init.body);
        requests.push({ url, ...init, body });
        const answer = answers.shift();
        return answer ? answer(body) : reply(embeddings(body.input));
    };
    const embedder = createVoyageEmbedder(KEY, fetch, async (ms) => waits.push(ms));
    return { embedder, requests, waits };
}

const status = (code) => () => new Response(`{"detail":"No good: ${KEY}"}`, { status: code });

/** The error a call fails with, after checking that no part of it has the key. */
async function failure(promise) {
    const error = await promise.then(
        () => assert.fail('the call did not fail'),
        (reason) => reason
    );
    assert.ok(!inspect(error, { depth: Infinity, showHidden: true }).includes(KEY), 'the error has the key');
    return error;
}

test('says which model it is and how long its vectors are', () => {
    const { embedder } = fake();
    assert.equal(embedder.model, 'voyage-4');
    assert.equal(embedder.dimensions, 1024);
});

test('documents are sent as documents', async () => {
    const { embedder, requests } = fake();
    assert.deepEqual(await embedder.embedDocuments(['1', '2']), [vectorFor('1'), vectorFor('2')]);
    assert.equal(requests.length, 1);
    const [{ url, method, headers, body }] = requests;
    assert.equal(url, 'https://api.voyageai.com/v1/embeddings');
    assert.equal(method, 'POST');
    assert.deepEqual(headers, { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' });
    assert.deepEqual(body, {
        model: 'voyage-4',
        input: ['1', '2'],
        input_type: 'document',
        output_dimension: 1024,
        truncation: false
    });
});

test('a query is sent as a query', async () => {
    const { embedder, requests } = fake();
    assert.deepEqual(await embedder.embedQuery('7'), vectorFor('7'));
    assert.deepEqual(requests[0].body.input, ['7']);
    assert.equal(requests[0].body.input_type, 'query');
});

test('no documents need no request', async () => {
    const { embedder, requests } = fake();
    assert.deepEqual(await embedder.embedDocuments([]), []);
    assert.equal(requests.length, 0);
});

test('many documents are batched by count and come back in order', async () => {
    const { embedder, requests } = fake();
    const texts = Array.from({ length: MAX_BATCH_TEXTS * 2 + 1 }, (_, i) => `${i}`);
    assert.deepEqual(await embedder.embedDocuments(texts), texts.map(vectorFor));
    assert.deepEqual(requests.map(({ body }) => body.input.length), [MAX_BATCH_TEXTS, MAX_BATCH_TEXTS, 1]);
});

test('long documents are batched by length, and one over the limit goes alone', async () => {
    const { embedder, requests } = fake();
    const long = (i, length) => `${i} `.padEnd(length, 'a');
    const half = MAX_BATCH_CHARACTERS / 2;
    const texts = [long(0, half), long(1, half), long(2, MAX_BATCH_CHARACTERS + 1), long(3, half), long(4, half + 1)];
    assert.deepEqual(await embedder.embedDocuments(texts), texts.map(vectorFor));
    assert.deepEqual(
        requests.map(({ body }) => body.input.map((text) => Number.parseInt(text, 10))),
        [[0, 1], [2], [3], [4]]
    );
});

test('vectors are put in input order by their index', async () => {
    const { embedder } = fake(({ input }) => reply(embeddings(input).reverse()));
    assert.deepEqual(await embedder.embedDocuments(['1', '2', '3']), ['1', '2', '3'].map(vectorFor));
});

test('429 and 5xx responses are retried, waiting longer each time', async () => {
    const { embedder, requests, waits } = fake(status(429), status(500), status(503));
    assert.deepEqual(await embedder.embedQuery('1'), vectorFor('1'));
    assert.equal(requests.length, 4);
    assert.deepEqual(waits, [1000, 2000, 4000]);
});

test('retries run out', async () => {
    const { embedder, requests, waits } = fake(...new Array(MAX_RETRIES + 1).fill(status(429)));
    const error = await failure(embedder.embedDocuments(['1']));
    assert.match(error.message, /status 429/);
    assert.equal(requests.length, MAX_RETRIES + 1);
    assert.equal(waits.length, MAX_RETRIES);
});

test('an embedder given no retries sends a request once', async () => {
    let requests = 0;
    const fetch = async () => {
        requests++;
        return status(503)();
    };
    const embedder = createVoyageEmbedder(KEY, fetch, async () => assert.fail('waited to retry'), 0);
    assert.match((await failure(embedder.embedQuery('1'))).message, /status 503/);
    assert.equal(requests, 1);
});

test('other error statuses fail at once, without the key', async () => {
    for (const code of [400, 401, 403, 404]) {
        const { embedder, requests, waits } = fake(status(code));
        const error = await failure(embedder.embedQuery('1'));
        assert.match(error.message, new RegExp(`status ${code}`));
        assert.equal(requests.length, 1);
        assert.deepEqual(waits, []);
    }
});

// As fetch does for a key that can't go in a header, the error here repeats the key
const noReply = () => {
    throw new TypeError(`Invalid header value: Bearer ${KEY}`);
};
/** A reply that starts well and then breaks off, as one does that times out half way. */
const brokenOff = () =>
    new Response(
        new ReadableStream({
            start(controller) {
                controller.enqueue(new TextEncoder().encode('{"data":['));
                controller.error(new Error(`Timed out: ${KEY}`));
            }
        })
    );

test('a request with no reply, or one that breaks off, is retried', async () => {
    const { embedder, requests, waits } = fake(noReply, brokenOff);
    assert.deepEqual(await embedder.embedDocuments(['1']), [vectorFor('1')]);
    assert.equal(requests.length, 3);
    assert.deepEqual(waits, [1000, 2000]);
});

test('retries with no reply run out, without the key', async () => {
    for (const answer of [noReply, brokenOff]) {
        const { embedder, requests } = fake(...new Array(MAX_RETRIES + 1).fill(answer));
        const error = await failure(embedder.embedQuery('1'));
        assert.match(error.message, /without a response/);
        assert.equal(requests.length, MAX_RETRIES + 1);
    }
});

test('an embedder given no retries fails at once when no reply comes', async () => {
    let requests = 0;
    const fetch = async () => {
        requests++;
        return noReply();
    };
    const embedder = createVoyageEmbedder(KEY, fetch, async () => assert.fail('waited to retry'), 0);
    assert.match((await failure(embedder.embedQuery('1'))).message, /without a response/);
    assert.equal(requests, 1);
});

test('a reply that is not JSON fails without the key', async () => {
    const { embedder } = fake(() => new Response(KEY, { status: 200 }));
    assert.match((await failure(embedder.embedQuery('1'))).message, /JSON/);
});

test('a vector of the wrong size fails', async () => {
    for (const embedding of [new Array(1023).fill(0), new Array(1025).fill(0), new Array(1024).fill(null), 'AAAA']) {
        const { embedder } = fake(() => reply([{ index: 0, embedding }]));
        await assert.rejects(embedder.embedQuery('1'), /not 1024 numbers/);
    }
});

test('the wrong number of vectors fails', async () => {
    for (const data of [[], embeddings(['1', '2', '3']), undefined]) {
        const { embedder } = fake(() => reply(data));
        await assert.rejects(embedder.embedDocuments(['1', '2']), /did not have 2 embeddings/);
    }
});

test('an index that is repeated or out of range fails', async () => {
    for (const index of [0, 2, -1, 0.5, undefined]) {
        const { embedder } = fake(() => {
            const [first, second] = embeddings(['1', '2']);
            return reply([first, { ...second, index }]);
        });
        await assert.rejects(embedder.embedDocuments(['1', '2']), /index/);
    }
});
