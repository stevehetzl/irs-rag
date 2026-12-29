// Jobs run with every client faked: no call reaches irs.gov, Voyage or a database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BATCH_PASSAGES, runJob, runWaiting } from '../lib/load-job.ts';
import { INTERRUPTED } from '../lib/job-store.ts';
import { fakeJobs } from './fixtures/fake-jobs.mjs';
import catalog from '../catalog.json' with { type: 'json' };
import publications from '../publications.json' with { type: 'json' };

const fixture = readFileSync(new URL('fixtures/publication.html', import.meta.url), 'utf8');
const page = (url) => new Response(fixture.replaceAll('999', url.split('/p').at(-1)));

const SECRETS = /made-up-(key|user|pass|host)/;

/** Everything a run needs, faked. The store starts with old passages for Publications 501 and 502. */
function fakeLoader(overrides = {}) {
    const jobs = fakeJobs();
    const stored = new Map([
        ['501', 'old passages'],
        ['502', 'old passages']
    ]);
    const fetched = [];
    const batches = [];
    const logged = [];
    const loader = {
        jobs,
        catalog,
        fetch: async (url) => {
            fetched.push(url);
            return page(url);
        },
        embedder: {
            model: 'made-up-model',
            dimensions: 1,
            async embedDocuments(texts) {
                batches.push(texts.length);
                return texts.map(() => [0]);
            }
        },
        store: {
            async replacePublication(passages, embeddings) {
                assert.equal(embeddings.length, passages.length);
                stored.set(passages[0].publication, passages);
            }
        },
        log: (message) => logged.push(message),
        batchSize: 2,
        ...overrides
    };
    return { loader, jobs, stored, fetched, batches, logged };
}

test('catalog.json lists about 30 publications, each at its own address, with the starting set', () => {
    assert.ok(catalog.length >= 25 && catalog.length <= 40, `${catalog.length} publications`);
    for (const { number, title, url } of catalog) {
        assert.ok(title.trim(), number);
        assert.equal(url, `https://www.irs.gov/publications/p${number.replace('-', '').toLowerCase()}`);
    }
    assert.equal(new Set(catalog.map(({ number }) => number)).size, catalog.length);
    for (const { number, url } of publications) {
        assert.equal(catalog.find((entry) => entry.number === number)?.url, url);
    }
});

test('a full job records each step, and the passages after each batch', async () => {
    const { loader, jobs, stored, fetched, batches, logged } = fakeLoader();
    await jobs.create('501');
    await runWaiting(loader);

    const total = stored.get('501').length;
    assert.ok(total > 2, 'the fixture makes more than one batch');
    const embedding = [0];
    for (let done = 2; done < total; done += 2) embedding.push(done);
    embedding.push(total);
    assert.deepEqual(jobs.history, [
        '501 downloading 0/0',
        '501 downloading 0/0',
        '501 splitting 0/0',
        ...embedding.map((done) => `501 embedding ${done}/${total}`),
        `501 storing ${total}/${total}`,
        `501 done ${total}/${total}`
    ]);
    assert.equal(batches.length, embedding.length - 1);
    assert.equal(
        batches.reduce((sum, size) => sum + size),
        total
    );
    assert.deepEqual(fetched, ['https://www.irs.gov/publications/p501']);
    const [job] = await jobs.list();
    assert.equal(job.error, null);
    assert.ok(job.finishedAt);
    assert.deepEqual(logged, []);
    assert.equal(BATCH_PASSAGES, 50);
});

/** A failure at each step, with what the owner is told. */
const FAILURES = {
    downloading: [
        { fetch: async () => new Response('Server error', { status: 500 }) },
        /Could not download .*status 500/
    ],
    splitting: [{ fetch: async () => new Response('<h1>Page Not Found</h1>') }, /No title found/],
    embedding: [
        {
            embedder: {
                model: 'made-up-model',
                async embedDocuments() {
                    throw Object.assign(new Error('refused the key made-up-key'), { status: 401 });
                }
            }
        },
        /^Could not embed the passages \(status 401\)\.$/
    ],
    storing: [
        {
            store: {
                async replacePublication() {
                    throw Object.assign(new Error('no access to postgres://made-up-user:made-up-pass@made-up-host'), {
                        code: '28P01'
                    });
                }
            }
        },
        /Could not store the passages \(28P01\)/
    ]
};

for (const [step, [overrides, message]] of Object.entries(FAILURES)) {
    test(`a job that fails while ${step} keeps the old passages`, async () => {
        const { loader, jobs, stored, logged } = fakeLoader(overrides);
        await jobs.create('501');
        await runWaiting(loader);

        const [job] = await jobs.list();
        assert.equal(job.status, 'failed');
        assert.match(job.error, message);
        assert.ok(jobs.history.at(-2).startsWith(`501 ${step} `), jobs.history.at(-2));
        assert.equal(stored.get('501'), 'old passages');
        assert.equal(logged.length, 1);
        assert.doesNotMatch(job.error + logged.join(), SECRETS);
    });
}

test('a job whose progress can’t be recorded fails, saying only the code', async () => {
    for (const failing of ['downloading', 'splitting', 'embedding', 'storing']) {
        const { loader, jobs, stored, logged } = fakeLoader();
        const { progress } = jobs;
        jobs.progress = async (id, status, ...rest) => {
            if (status !== failing) return progress(id, status, ...rest);
            throw Object.assign(new Error('lost made-up-host'), { code: '08006' });
        };
        await jobs.create('501');
        await runWaiting(loader);

        const [job] = await jobs.list();
        assert.equal(job.error, 'Could not record the progress (08006).', failing);
        assert.equal(stored.get('501'), 'old passages');
        assert.doesNotMatch(logged.join(), SECRETS);
    }
});

test('a job whose end can’t be recorded is logged by the code and doesn’t reject', async () => {
    const { loader, jobs, logged } = fakeLoader();
    jobs.finish = async () => {
        throw Object.assign(new Error('lost made-up-host'), { code: '08006' });
    };
    await jobs.create('501');
    await runWaiting(loader);
    assert.deepEqual(logged, ['Load job 1 could not be recorded (08006)']);
});

test('when the jobs can’t be read, nothing runs and only the code is logged', async () => {
    const { loader, jobs, fetched, logged } = fakeLoader();
    jobs.claim = async () => {
        throw Object.assign(new Error('lost made-up-host'), { code: '42P01' });
    };
    await runWaiting(loader);
    assert.deepEqual(fetched, []);
    assert.deepEqual(logged, ['Could not start a load job (42P01)']);
});

test('two runs at once take the jobs one after the other, in the order they were made', async () => {
    const { loader, jobs, stored } = fakeLoader();
    await Promise.all([jobs.create('502'), jobs.create('501')]);
    await Promise.all([runWaiting(loader), runWaiting(loader)]);

    const order = jobs.history.map((line) => line.split(' ')[0]);
    assert.deepEqual(order, [...order].sort().reverse(), 'all of 502, then all of 501');
    assert.deepEqual(
        jobs.rows.map(({ status }) => status),
        ['done', 'done']
    );
    for (const number of ['501', '502']) assert.ok(stored.get(number).length);
});

test('a run that has gone on too long leaves the next job waiting, and says so', async () => {
    const { loader, jobs } = fakeLoader({ claimWindowMs: 0 });
    await jobs.create('501');
    await jobs.create('502');
    assert.equal(await runWaiting(loader), true);
    assert.deepEqual(
        jobs.rows.map(({ status }) => status),
        ['done', 'waiting']
    );
    // The next run takes the last one, so no further run is wanted
    assert.equal(await runWaiting(loader), false);
});

test('a run wants no other when none waits, one runs elsewhere, or the jobs can’t be read', async () => {
    const empty = fakeLoader({ claimWindowMs: 0 });
    assert.equal(await runWaiting(empty.loader), false);

    const busy = fakeLoader();
    await busy.jobs.create('501');
    await busy.jobs.create('502');
    await busy.jobs.claim();
    assert.equal(await runWaiting(busy.loader), false);

    const broken = fakeLoader({ claimWindowMs: 0 });
    await broken.jobs.create('501');
    broken.jobs.list = async () => {
        throw Object.assign(new Error('lost made-up-host'), { code: '08006' });
    };
    assert.equal(await runWaiting(broken.loader), false);
    assert.deepEqual(broken.logged, ['Could not start a load job (08006)']);
});

test('a job with no update for 2 minutes counts as interrupted, and can be started again', async () => {
    const { loader, jobs, stored } = fakeLoader();
    await jobs.create('501');
    // Claimed, and then its server stops
    await jobs.claim();
    jobs.time += 119_000;
    assert.equal((await jobs.list())[0].status, 'downloading');
    jobs.time += 2000;
    const [job] = await jobs.list();
    assert.equal(job.status, 'failed');
    assert.equal(job.error, INTERRUPTED);

    const again = await jobs.create('501');
    assert.notEqual(again.id, job.id);
    await runWaiting(loader);
    assert.equal((await jobs.list())[0].status, 'done');
    assert.notEqual(stored.get('501'), 'old passages');
});

test('a job that was taken for interrupted stops, and stores nothing', async () => {
    const { loader, jobs, stored } = fakeLoader();
    loader.embedder.embedDocuments = async (texts) => {
        jobs.time += 121_000;
        await jobs.list();
        return texts.map(() => [0]);
    };
    await jobs.create('501');
    await runWaiting(loader);

    const [job] = await jobs.list();
    assert.equal(job.error, INTERRUPTED);
    assert.equal(stored.get('501'), 'old passages');
});

test('a step that takes long still says that the job is alive', async () => {
    const { loader, jobs } = fakeLoader({ heartbeatMs: 5, batchSize: 1000 });
    loader.embedder.embedDocuments = async (texts) => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        return texts.map(() => [0]);
    };
    await jobs.create('501');
    await runWaiting(loader);
    assert.ok(jobs.touches > 0);
    const { touches } = jobs;
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(jobs.touches, touches, 'it stops when the job does');
});

test('a publication that is not on the list is never downloaded', async () => {
    const { loader, jobs, fetched } = fakeLoader();
    await jobs.create('999');
    await runJob(await jobs.claim(), loader);

    const [job] = await jobs.list();
    assert.equal(job.error, 'This publication is not on the list.');
    assert.deepEqual(fetched, []);
});
