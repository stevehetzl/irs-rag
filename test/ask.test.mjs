import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { DEADLINE_MS, MAX_BODY_BYTES, ask, readQuestion } from '../lib/ask.ts';
import { LIMITS } from '../lib/limits.ts';
import { createVoyageEmbedder } from '../lib/voyage.ts';

const SECRET = 'made-up-secret';
const IP = '203.0.113.7';
const QUESTION = 'Must I file?';
/** What a provider might say in an error. None of it may reach a visitor or a log. */
const LEAK = 'made-up-provider-message with made-up-key-123';

const row = {
    id: 'p999-2025-0',
    publication: '999',
    title: 'A made-up publication',
    tax_year: 2025,
    headings: ['Made-up chapter'],
    url: 'https://example.com/p999#filing',
    position: 0,
    text: 'Made-up passage 0.',
    similarity: 0.9
};

const cited = {
    type: 'text',
    text: 'You must file.',
    citations: [
        {
            type: 'content_block_location',
            document_index: 0,
            start_block_index: 0,
            end_block_index: 1,
            cited_text: 'Made-up passage 0.'
        }
    ]
};

const providerError = (status) => Object.assign(new Error(LEAK), { status });

/**
 * Fake services and a fake log. `counts` is what the database says about the limits, and each of
 * `failing` ('cleanup', 'count', 'embedding', 'search' or 'answer') is thrown by that step.
 */
function fake({ counts = { visitor_ok: true, site_ok: true }, rows = [row], content = [cited], failing = {} } = {}) {
    const queries = [];
    const embedded = [];
    const asked = [];
    const logged = [];
    const fail = (step) => {
        if (step in failing) throw failing[step];
    };
    const services = {
        rateLimitSecret: SECRET,
        db: {
            async query(text, values) {
                queries.push({ text, values });
                if (text.startsWith('DELETE FROM question_counts')) {
                    fail('cleanup');
                    return { rows: [] };
                }
                if (text.includes('INSERT INTO question_counts')) {
                    fail('count');
                    return { rows: counts ? [counts] : [] };
                }
                fail('search');
                return { rows };
            }
        },
        embedder: {
            model: 'made-up-model',
            async embedQuery(text) {
                embedded.push(text);
                fail('embedding');
                return [1, 0];
            }
        },
        claude: {
            messages: {
                async create(params) {
                    asked.push(params);
                    fail('answer');
                    return { content, stop_reason: 'end_turn' };
                }
            }
        }
    };
    const run = (question = QUESTION) => ask(question, IP, () => services, (line) => logged.push(line));
    return { run, queries, embedded, asked, logged };
}

test('a question is counted, embedded, searched for 8 passages and answered', async () => {
    const { run, queries, embedded, asked, logged } = fake();
    const { status, body } = await run(`  ${QUESTION}\n`);

    assert.equal(status, 200);
    assert.equal(body.kind, 'answer');
    assert.deepEqual(body.parts, [{ text: 'You must file.', passageIds: ['p999-2025-0'] }]);
    assert.deepEqual(body.sources.map(({ id }) => id), ['p999-2025-0']);
    assert.deepEqual(embedded, [QUESTION]);
    const [cleanup, count, search] = queries;
    assert.match(cleanup.text, /^DELETE FROM question_counts WHERE expires_at </);
    assert.match(count.text, /INSERT INTO question_counts/);
    assert.deepEqual(search.values, ['[1,0]', 'made-up-model', 8]);
    assert.equal(asked[0].messages[0].content.at(-1).text, QUESTION);
    assert.deepEqual(logged, []);
});

test('the limits are 10 an hour for a visitor and 50 a day for the site, checked in one statement', async () => {
    const { run, queries } = fake();
    await run();

    assert.deepEqual(LIMITS, { visitorPerHour: 10, sitePerDay: 50 });
    const { text, values } = queries[1];
    assert.deepEqual(values.slice(1), [10, 50]);
    assert.match(text, /date_trunc\('hour', now\(\), 'UTC'\)/);
    assert.match(text, /date_trunc\('day', now\(\), 'UTC'\)/);
    assert.match(text, /WHERE counts\.questions < \$2/);
    assert.match(text, /WHERE counts\.questions < \$3/);
    // The site counts only what the visitor's limit let through
    assert.match(text, /SELECT 'site', .+ FROM visitor/);
});

test('the database gets an HMAC of the IP address, never the address or the question', async () => {
    const { run, queries } = fake();
    await run();

    assert.equal(queries[1].values[0], createHmac('sha256', SECRET).update(IP).digest('hex'));
    const sent = JSON.stringify(queries);
    assert.ok(!sent.includes(IP));
    assert.ok(!sent.includes(QUESTION));
});

test('a question the passages do not answer gets no answer', async () => {
    for (const options of [{ content: [{ type: 'text', text: "They don't say.", citations: null }] }, { rows: [] }]) {
        assert.deepEqual(await fake(options).run(), { status: 200, body: { kind: 'no-answer' } });
    }
});

test('a bad question is refused before anything is called', async () => {
    const bad = [undefined, null, 42, ['Must I file?'], { text: 'Must I file?' }, '', 'ab', '   ab   ', 'a'.repeat(501)];
    for (const question of bad) {
        let connected = false;
        const connect = () => {
            connected = true;
            return assert.fail('connected for a bad question');
        };
        const { status, body } = await ask(question, IP, connect);
        assert.equal(status, 400);
        assert.match(body.error, /3 to 500 characters/);
        assert.equal(connected, false);
    }
});

test('a question of 3 or 500 characters after trimming is taken', async () => {
    for (const question of ['abc', `  ${'a'.repeat(500)}  `]) {
        assert.equal((await fake().run(question)).status, 200);
    }
});

test('a limit that was reached is named, and Voyage and Claude are not called', async () => {
    const cases = [
        [{ visitor_ok: false, site_ok: false }, /limit of 10 questions an hour/],
        [{ visitor_ok: true, site_ok: false }, /site has reached its limit of 50 questions a day/]
    ];
    for (const [counts, message] of cases) {
        const { run, embedded, asked } = fake({ counts });
        const { status, body } = await run();
        assert.equal(status, 429);
        assert.match(body.error, message);
        assert.deepEqual(embedded, []);
        assert.deepEqual(asked, []);
    }
});

test('a count that cannot be checked refuses the question, and Voyage and Claude are not called', async () => {
    const options = [
        { failing: { cleanup: new Error(LEAK) } },
        { failing: { count: new Error(LEAK) } },
        // No row, or a row without the answers
        { counts: null },
        { counts: {} },
        { counts: { visitor_ok: true } }
    ];
    for (const option of options) {
        const { run, embedded, asked, logged } = fake(option);
        const { status, body } = await run();
        assert.equal(status, 503);
        assert.ok(!body.error.includes(LEAK));
        assert.deepEqual(embedded, []);
        assert.deepEqual(asked, []);
        assert.deepEqual(logged, ['Ask failed at the limit check step (status none)']);
    }
});

test('a failure at each step is a 503 that logs only the step and the status', async () => {
    const cases = [
        ['embedding', 'embedding', 429],
        ['search', 'search', undefined],
        // As when the spending cap is reached
        ['answer', 'answer', 400],
        ['answer', 'answer', 529]
    ];
    for (const [failing, step, status] of cases) {
        const { run, logged } = fake({ failing: { [failing]: providerError(status) } });
        const reply = await run();
        assert.equal(reply.status, 503);
        assert.deepEqual(reply.body, {
            error: 'The question could not be answered right now. Please try again later.'
        });
        assert.deepEqual(logged, [`Ask failed at the ${step} step (status ${status ?? 'none'})`]);
    }
});

test('a failure to set up the services is a 503', async () => {
    const logged = [];
    const connect = () => {
        throw new Error(LEAK);
    };
    const { status, body } = await ask(QUESTION, IP, connect, (line) => logged.push(line));
    assert.equal(status, 503);
    assert.ok(!body.error.includes(LEAK));
    assert.deepEqual(logged, ['Ask failed at the setup step (status none)']);
});

test("Voyage's status is logged, and nothing it said", async () => {
    const logged = [];
    const embedder = createVoyageEmbedder('made-up-key-123', async () => new Response(LEAK, { status: 402 }));
    const db = { query: async () => ({ rows: [{ visitor_ok: true, site_ok: true }] }) };
    const services = { db, embedder, claude: {}, rateLimitSecret: SECRET };
    const { status } = await ask(QUESTION, IP, () => services, (line) => logged.push(line));
    assert.equal(status, 503);
    assert.deepEqual(logged, ['Ask failed at the embedding step (status 402)']);
});

test('a question past its deadline is a 503, and no further step is started', async () => {
    assert.ok(DEADLINE_MS < 60_000);
    const logged = [];
    let finishEmbedding;
    let searches = 0;
    const services = {
        rateLimitSecret: SECRET,
        db: {
            async query(text) {
                if (!text.includes('question_counts')) searches++;
                return { rows: [{ visitor_ok: true, site_ok: true }] };
            }
        },
        embedder: { model: 'made-up-model', embedQuery: () => new Promise((resolve) => (finishEmbedding = resolve)) },
        claude: {}
    };
    const { status } = await ask(QUESTION, IP, () => services, (line) => logged.push(line), 10);
    assert.equal(status, 503);

    finishEmbedding([1, 0]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(searches, 0);
    assert.deepEqual(logged, ['Ask failed at the embedding step (status none)']);
});

const post = (body) => new Request('http://localhost/api/ask', { method: 'POST', body, duplex: 'half' });

test('the question is read from the JSON body', async () => {
    assert.deepEqual(await readQuestion(post(JSON.stringify({ question: QUESTION }))), { question: QUESTION });
    // What it is gets checked by `ask`
    assert.deepEqual(await readQuestion(post('null')), { question: undefined });
});

test('a body that is not JSON is refused', async () => {
    for (const body of [undefined, '', 'Must I file?', '{"question":']) {
        assert.equal((await readQuestion(post(body))).status, 400);
    }
});

test('the longest question fits in a body, even with every character escaped', async () => {
    const body = `{"question":"${'\\u00e9'.repeat(500)}"}`;
    assert.deepEqual(await readQuestion(post(body)), { question: 'é'.repeat(500) });
});

test('an oversized body is refused, without reading the rest of it', async () => {
    assert.equal((await readQuestion(post('x'.repeat(MAX_BODY_BYTES + 1)))).status, 413);

    let pulls = 0;
    let cancelled = false;
    const endless = new ReadableStream({
        pull(controller) {
            pulls++;
            controller.enqueue(new Uint8Array(1024));
        },
        cancel() {
            cancelled = true;
        }
    });
    assert.equal((await readQuestion(post(endless))).status, 413);
    assert.ok(cancelled);
    assert.ok(pulls < 10);
});
