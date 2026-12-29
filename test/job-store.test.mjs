// The statements sent to the database, seen through a fake client.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { INTERRUPTED, createJobs } from '../lib/job-store.ts';

const schema = readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8');

const row = {
    id: 7,
    publication: '501',
    status: 'embedding',
    passages_done: 50,
    passages_total: 120,
    error: null,
    created_at: new Date(1000),
    updated_at: new Date(2000),
    finished_at: null,
    seen: false
};

/** A fake client that answers each query with `rows`, and fails one that matches `failing`. */
function fakeClient({ rows = [], failing, code } = {}) {
    const queries = [];
    return {
        queries,
        async query(text, values) {
            queries.push({ text, values });
            if (failing?.test(text)) throw Object.assign(new Error('made-up failure'), { code });
            return { rows };
        }
    };
}

/** The queries but the first, which must be the one that fails the jobs left without an update. */
function afterExpiring({ queries }) {
    const [expire, ...rest] = queries;
    assert.match(expire.text, /SET status = 'failed'/);
    assert.match(expire.text, /status IN \('downloading', 'splitting', 'embedding', 'storing'\)/);
    assert.match(expire.text, /updated_at < now\(\) - make_interval\(secs => \$2\)/);
    assert.deepEqual(expire.values, [INTERRUPTED, 120]);
    return rest;
}

test('a job is made, or the publication’s unfinished one is returned', async () => {
    const client = fakeClient({ rows: [row] });
    const job = await createJobs(client).create('501');
    const [create] = afterExpiring(client);
    assert.match(create.text, /ON CONFLICT \(publication\) WHERE status NOT IN \('done', 'failed'\)/);
    assert.deepEqual(create.values, ['501']);
    assert.deepEqual(job, {
        id: 7,
        publication: '501',
        status: 'embedding',
        done: 50,
        total: 120,
        error: null,
        createdAt: new Date(1000),
        updatedAt: new Date(2000),
        finishedAt: null,
        seen: false
    });
});

test('the jobs are listed newest first', async () => {
    const client = fakeClient({ rows: [row] });
    const jobs = await createJobs(client).list();
    const [list] = afterExpiring(client);
    assert.match(list.text, /ORDER BY id DESC LIMIT \$1/);
    assert.equal(jobs[0].total, 120);
});

test('the oldest waiting job is claimed, only while none is running', async () => {
    const client = fakeClient({ rows: [row] });
    assert.equal((await createJobs(client).claim()).id, 7);
    const [claim] = afterExpiring(client);
    assert.match(claim.text, /WHERE status = 'waiting' ORDER BY id LIMIT 1/);
    assert.match(claim.text, /NOT EXISTS \(SELECT 1 FROM load_jobs WHERE status IN/);
    assert.equal(await createJobs(fakeClient()).claim(), null);
});

test('a claim that loses to another gets nothing, and any other error is passed on', async () => {
    const lost = fakeClient({ failing: /SET status = 'downloading'/, code: '23505' });
    assert.equal(await createJobs(lost).claim(), null);
    const broken = fakeClient({ failing: /SET status = 'downloading'/, code: '42P01' });
    await assert.rejects(createJobs(broken).claim(), /made-up failure/);
});

test('the database itself allows one running job, and one unfinished job for a publication', () => {
    assert.match(
        schema,
        /CREATE UNIQUE INDEX IF NOT EXISTS load_jobs_one_running ON load_jobs \(\(true\)\)\s+WHERE status IN \('downloading', 'splitting', 'embedding', 'storing'\);/
    );
    assert.match(
        schema,
        /CREATE UNIQUE INDEX IF NOT EXISTS load_jobs_one_unfinished ON load_jobs \(publication\)\s+WHERE status NOT IN \('done', 'failed'\);/
    );
    // Safe to run again
    assert.doesNotMatch(schema, /CREATE (TABLE|UNIQUE INDEX|INDEX|EXTENSION) (?!IF NOT EXISTS)/);
});

test('progress, a sign of life and an end change only a running job', async () => {
    const client = fakeClient({ rows: [{ id: 7 }] });
    const jobs = createJobs(client);
    assert.equal(await jobs.progress(7, 'embedding', 50, 120), true);
    await jobs.touch(7);
    await jobs.finish(7, null);
    await jobs.finish(7, 'It failed.');

    for (const { text } of client.queries) assert.match(text, /WHERE id = \$1 AND status IN \('downloading'/);
    const [progress, touch, done, failed] = client.queries;
    assert.deepEqual(progress.values, [7, 'embedding', 50, 120]);
    assert.deepEqual(touch.values, [7]);
    assert.deepEqual(done.values, [7, 'done', null]);
    assert.deepEqual(failed.values, [7, 'failed', 'It failed.']);
    assert.equal(await createJobs(fakeClient()).progress(7, 'storing', 1, 1), false);
});

test('only finished jobs are marked as seen', async () => {
    const client = fakeClient();
    await createJobs(client).see([7, 8]);
    const [see] = client.queries;
    assert.match(see.text, /SET seen = true WHERE id = ANY\(\$1::int\[\]\) AND status IN \('done', 'failed'\)/);
    assert.deepEqual(see.values, [[7, 8]]);
});

test('a publication’s passages are removed in one statement that checks for a job of it', async () => {
    const client = fakeClient({ rows: [{ busy: false, removed: 12 }] });
    assert.deepEqual(await createJobs(client).remove('501'), { busy: false, removed: 12 });
    const [remove] = afterExpiring(client);
    assert.match(remove.text, /DELETE FROM passages WHERE publication = \$1 AND NOT EXISTS/);
    assert.deepEqual(remove.values, ['501']);
});
