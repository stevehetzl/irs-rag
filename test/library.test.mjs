// The publications the database holds, with the database faked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listLoaded, readLibrary } from '../lib/library.ts';

const row = (publication, passages, loaded_at = null) => ({
    publication,
    title: `Made-up publication ${publication}`,
    tax_year: 2025,
    url: `https://www.irs.gov/publications/p${publication}`,
    passages,
    loaded_at
});

const codeError = (code) => Object.assign(new Error('made-up-host refused made-up-user'), { code });

test('the loaded publications come in the order of their numbers', async () => {
    const time = new Date('2026-01-01T00:00:00Z');
    const queries = [];
    const db = {
        async query(text) {
            queries.push(text);
            return { rows: [row('501', 3, time), row('590-B', 2), row('17', 9), row('590-A', 1)] };
        }
    };
    const loaded = await listLoaded(db);
    assert.deepEqual(
        loaded.map(({ number }) => number),
        ['17', '501', '590-A', '590-B']
    );
    assert.deepEqual(loaded[1], {
        number: '501',
        title: 'Made-up publication 501',
        taxYear: 2025,
        url: 'https://www.irs.gov/publications/p501',
        passages: 3,
        loadedAt: time
    });
    assert.equal(queries.length, 1);
    // A passage's address has its section after "#", which is not the publication's
    assert.match(queries[0], /split_part\(min\(url\), '#', 1\)/);
    assert.match(queries[0], /max\(loaded_at\)/);
});

test('a publication with a revision date is listed with it, and with no tax year', async () => {
    const db = {
        async query() {
            return { rows: [{ ...row('54', 2), tax_year: null, revision: '12/2025' }] };
        }
    };
    const [publication] = await listLoaded(db);
    assert.equal(publication.revision, '12/2025');
    assert.ok(!('taxYear' in publication));
});

test('a database without the column for the load time still lists them', async () => {
    const queries = [];
    const db = {
        async query(text) {
            queries.push(text);
            if (text.includes('loaded_at)')) throw codeError('42703');
            return { rows: [row('501', 3)] };
        }
    };
    const [publication] = await listLoaded(db);
    assert.equal(publication.loadedAt, null);
    assert.match(queries[1], /NULL AS loaded_at/);
});

test('any other database error is passed on', async () => {
    const db = {
        async query() {
            throw codeError('42P01');
        }
    };
    await assert.rejects(listLoaded(db), { code: '42P01' });
});

const fallback = [{ number: '501', title: 'From the file', url: 'https://www.irs.gov/publications/p501' }];

test('the home page lists what the database holds, with its passages counted', async () => {
    const read = async () => [
        { number: '502', passages: 4 },
        { number: '17', passages: 1000 }
    ];
    const library = await readLibrary(read, fallback);
    assert.equal(library.passages, 1004);
    assert.equal(library.publications.length, 2);
    assert.deepEqual(await readLibrary(async () => [], fallback), { publications: [], passages: 0 });
});

test('with no database, or one that fails, the home page lists the file’s publications', async () => {
    const logged = [];
    const log = (message) => logged.push(message);
    assert.deepEqual(await readLibrary(null, fallback, log), { publications: fallback, passages: null });
    assert.deepEqual(logged, []);
    const failing = async () => {
        throw codeError('ECONNREFUSED');
    };
    assert.deepEqual(await readLibrary(failing, fallback, log), { publications: fallback, passages: null });
    assert.deepEqual(logged, ['Reading the library failed (ECONNREFUSED)']);
});
