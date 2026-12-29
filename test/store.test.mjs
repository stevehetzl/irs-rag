import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SEARCH_LIMIT, replacePublication, searchPassages } from '../lib/store.ts';

const passage = (position, publication = '999') => ({
    id: `p${publication}-2025-${position}`,
    publication,
    title: 'A made-up publication',
    taxYear: 2025,
    headings: ['Made-up chapter', 'Filing'],
    url: 'https://example.com/p999#filing',
    position,
    text: `Made-up passage ${position}.`
});

/** A fake client. A query whose text starts with one of `failing` is rejected with its own error. */
function fakeClient({ rows = [], failing = [] } = {}) {
    const queries = [];
    return {
        queries,
        async query(text, values) {
            queries.push({ text, values });
            const start = failing.find((prefix) => text.startsWith(prefix));
            if (start) throw new Error(`${start} failed`);
            return { rows };
        }
    };
}

/** A fake pool that hands out one connection and notes how it was given back. */
function fakePool(options) {
    const connection = fakeClient(options);
    const releases = [];
    let connects = 0;
    return {
        connection,
        releases,
        get connects() {
            return connects;
        },
        totalCount: 0,
        async connect() {
            connects++;
            return Object.assign(connection, { release: (destroy) => releases.push(destroy) });
        },
        query() {
            assert.fail('a transaction query went to the pool, not to one connection');
        }
    };
}

/** The first word of each query, to show the order of the statements. */
const statements = ({ queries }) => queries.map(({ text }) => text.trim().split(/\s+/)[0]);

test("a publication's old passages are deleted and the new ones inserted in one transaction", async () => {
    const client = fakeClient();
    const passages = [passage(0), passage(1)];
    await replacePublication(client, passages, [[1, 0], [0, 0.5]], 'made-up-model');

    assert.deepEqual(statements(client), ['BEGIN', 'DELETE', 'INSERT', 'INSERT', 'COMMIT']);
    const [, remove, first, second] = client.queries;
    // Every tax year goes, so the year is not part of the condition
    assert.equal(remove.text, 'DELETE FROM passages WHERE publication = $1');
    assert.deepEqual(remove.values, ['999']);
    assert.match(first.text, /\$11::vector/);
    assert.deepEqual(first.values, [
        'p999-2025-0',
        '999',
        'A made-up publication',
        2025,
        null,
        ['Made-up chapter', 'Filing'],
        'https://example.com/p999#filing',
        0,
        'Made-up passage 0.',
        'made-up-model',
        '[1,0]'
    ]);
    assert.equal(second.values[0], 'p999-2025-1');
    assert.equal(second.values.at(-1), '[0,0.5]');
});

test('values are sent as parameters, never written into the statement', async () => {
    const client = fakeClient();
    const hostile = { ...passage(0), text: "'); DROP TABLE passages; --" };
    await replacePublication(client, [hostile], [[1]], 'made-up-model');
    for (const { text } of client.queries) assert.doesNotMatch(text, /DROP TABLE/);
    assert.ok(client.queries[2].values.includes(hostile.text));
});

test('with a pool, the whole transaction uses one connection, then gives it back', async () => {
    const pool = fakePool();
    await replacePublication(pool, [passage(0)], [[1]], 'made-up-model');
    assert.equal(pool.connects, 1);
    assert.deepEqual(statements(pool.connection), ['BEGIN', 'DELETE', 'INSERT', 'COMMIT']);
    assert.deepEqual(pool.releases, [false]);
});

test('an error rolls the transaction back and is passed on', async () => {
    for (const failing of ['DELETE', 'INSERT', 'COMMIT']) {
        const pool = fakePool({ failing: [failing] });
        await assert.rejects(
            replacePublication(pool, [passage(0), passage(1)], [[1], [1]], 'made-up-model'),
            new RegExp(`${failing} failed`)
        );
        const run = statements(pool.connection);
        assert.equal(run.at(-1), 'ROLLBACK');
        assert.equal(run.filter((statement) => statement === 'COMMIT').length, failing === 'COMMIT' ? 1 : 0);
        assert.deepEqual(pool.releases, [false]);
    }
});

test('if the rollback fails too, the first error is passed on and the connection dropped', async () => {
    const pool = fakePool({ failing: ['INSERT', 'ROLLBACK'] });
    await assert.rejects(replacePublication(pool, [passage(0)], [[1]], 'made-up-model'), /INSERT failed/);
    assert.deepEqual(pool.releases, [true]);
});

test('passages that cannot replace one publication are refused before any query', async () => {
    const cases = [
        [[], [], /no passages/],
        [[passage(0), passage(0, '501')], [[1], [1]], /more than one publication/],
        [[passage(0), passage(1)], [[1]], /2 passages but 1 embeddings/]
    ];
    for (const [passages, embeddings, message] of cases) {
        const pool = fakePool();
        await assert.rejects(replacePublication(pool, passages, embeddings, 'made-up-model'), message);
        assert.equal(pool.connects, 0);
    }
});

test("a search asks for the model's passages nearest by cosine distance", async () => {
    const client = fakeClient();
    assert.deepEqual(await searchPassages(client, [0.25, -1], 'made-up-model'), []);
    assert.equal(client.queries.length, 1);
    const [{ text, values }] = client.queries;
    assert.match(text, /1 - \(embedding <=> \$1::vector\) AS similarity/);
    assert.match(text, /WHERE embedding_model = \$2\s+ORDER BY embedding <=> \$1::vector\s+LIMIT \$3/);
    assert.deepEqual(values, ['[0.25,-1]', 'made-up-model', DEFAULT_SEARCH_LIMIT]);
    assert.equal(DEFAULT_SEARCH_LIMIT, 8);
});

test('a search takes another limit', async () => {
    const client = fakeClient();
    await searchPassages(client, [1], 'made-up-model', 3);
    assert.equal(client.queries[0].values[2], 3);
});

test('a passage with a revision date is stored and read back without a tax year', async () => {
    const revised = { ...passage(0), id: 'p999-rev2025-12-0', revision: '12/2025' };
    delete revised.taxYear;
    const client = fakeClient();
    await replacePublication(client, [revised], [[1]], 'made-up-model');
    assert.deepEqual(client.queries[2].values.slice(3, 5), [null, '12/2025']);

    const rows = [{ ...revised, tax_year: null, similarity: 0.9 }];
    assert.deepEqual(await searchPassages(fakeClient({ rows }), [1], 'made-up-model'), [
        { passage: revised, similarity: 0.9 }
    ]);
});

test('rows come back as passages with their similarity, in the same order', async () => {
    const row = ({ taxYear, ...rest }, similarity) => ({ ...rest, tax_year: taxYear, similarity });
    const client = fakeClient({ rows: [row(passage(4), 0.9), row(passage(2), 0.5)] });
    assert.deepEqual(await searchPassages(client, [1], 'made-up-model'), [
        { passage: passage(4), similarity: 0.9 },
        { passage: passage(2), similarity: 0.5 }
    ]);
});
