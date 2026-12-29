// What the owner's page shows: the stages, the bar, the time, the announcements and the filter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    announcement,
    barOf,
    filterCatalog,
    isActive,
    latestJobs,
    resetPlan,
    resetSummary,
    shownJobs,
    stagesOf,
    timeTaken
} from '../lib/load-view.ts';

const job = (id, publication, status, fields) => ({
    id,
    publication,
    status,
    done: 0,
    total: 0,
    error: status === 'failed' ? 'Made-up error.' : null,
    createdAt: '2026-01-01T00:00:00.000Z',
    finishedAt: status === 'done' || status === 'failed' ? '2026-01-01T00:01:00.000Z' : null,
    ...fields
});

const states = (status) => stagesOf(status).map(({ name, state }) => `${name} ${state}`);

test('the four stages are named, with the current one marked and those before it done', () => {
    assert.deepEqual(states('downloading'), ['Download current', 'Split todo', 'Embed todo', 'Store todo']);
    assert.deepEqual(states('splitting'), ['Download done', 'Split current', 'Embed todo', 'Store todo']);
    assert.deepEqual(states('embedding'), ['Download done', 'Split done', 'Embed current', 'Store todo']);
    assert.deepEqual(states('storing'), ['Download done', 'Split done', 'Embed done', 'Store current']);
});

test('a waiting job has started no stage', () => {
    assert.deepEqual(states('waiting'), ['Download todo', 'Split todo', 'Embed todo', 'Store todo']);
});

test('the bar shows the recorded counts, only while there are some to show', () => {
    assert.deepEqual(barOf(job(1, '501', 'embedding', { done: 320, total: 841 })), {
        done: 320,
        total: 841,
        label: '320 of 841 passages'
    });
    assert.equal(barOf(job(1, '17', 'embedding', { done: 0, total: 1200 })).label, '0 of 1,200 passages');
    assert.equal(barOf(job(1, '501', 'storing', { done: 5, total: 5 })).done, 5);
    for (const status of ['waiting', 'downloading', 'splitting', 'done', 'failed']) {
        assert.equal(barOf(job(1, '501', status, { done: 1, total: 5 })), null, status);
    }
    assert.equal(barOf(job(1, '501', 'embedding')), null);
});

test('the time taken runs from when the load was asked for, to now or to its end', () => {
    const start = Date.parse('2026-01-01T00:00:00.000Z');
    const running = job(1, '501', 'embedding');
    assert.equal(timeTaken(running, start + 8_900), '8 s');
    assert.equal(timeTaken(running, start + 125_000), '2 min 5 s');
    // A clock a little behind the database's gives no time below nothing
    assert.equal(timeTaken(running, start - 500), '0 s');
    assert.equal(timeTaken(job(1, '501', 'done'), start + 999_000), '1 min 0 s');
});

test('only a job that is waiting or running is active', () => {
    assert.deepEqual(
        ['waiting', 'downloading', 'splitting', 'embedding', 'storing', 'done', 'failed'].filter((status) =>
            isActive({ status })
        ),
        ['waiting', 'downloading', 'splitting', 'embedding', 'storing']
    );
});

test('a publication’s newest job is the one that counts', () => {
    const jobs = [job(3, '501', 'done'), job(2, '502', 'waiting'), job(1, '501', 'failed')];
    assert.deepEqual(
        latestJobs(jobs).map(({ id }) => id),
        [3, 2]
    );
    assert.deepEqual(
        shownJobs(jobs, []).map(({ id }) => id),
        [2]
    );
});

test('the running job is shown first, then those waiting in their order, then the failed', () => {
    const jobs = [job(4, '17', 'waiting'), job(3, '596', 'waiting'), job(2, '502', 'embedding'), job(1, '501', 'failed')];
    assert.deepEqual(
        shownJobs(jobs, []).map(({ publication }) => publication),
        ['502', '596', '17', '501']
    );
});

test('a failed job is shown until its publication is loaded after it', () => {
    const failed = [job(1, '501', 'failed')];
    const shown = (loadedAt) => shownJobs(failed, [{ number: '501', loadedAt }]).length;
    assert.equal(shownJobs(failed, []).length, 1);
    assert.equal(shown(null), 1);
    assert.equal(shown('2025-12-01T00:00:00.000Z'), 1);
    assert.equal(shown('2026-01-02T00:00:00.000Z'), 0);
});

test('a reset removes what is not original and loads only what is missing', () => {
    const plan = (...loaded) => resetPlan(loaded.map((number) => ({ number })), ['17', '501']);
    assert.deepEqual(plan('17', '501'), { remove: [], load: [] });
    assert.deepEqual(plan('17', '501', '505'), { remove: ['505'], load: [] });
    assert.deepEqual(plan('501', '505', '970'), { remove: ['505', '970'], load: ['17'] });
    assert.deepEqual(plan(), { remove: [], load: ['17', '501'] });
});

test('a reset says what it will do', () => {
    assert.equal(resetSummary({ remove: ['505'], load: [] }), 'This removes 505.');
    assert.equal(resetSummary({ remove: [], load: ['17', '501'] }), 'This loads 17 and 501.');
    assert.equal(
        resetSummary({ remove: ['505', '590-A', '970'], load: ['17'] }),
        'This removes 505, 590-A, and 970, then loads 17.'
    );
});

test('a screen reader is told of new stages, without any counts', () => {
    const before = [job(2, '502', 'waiting'), job(1, '501', 'embedding', { done: 1, total: 9 })];
    const counted = [before[0], job(1, '501', 'embedding', { done: 8, total: 9 })];
    assert.equal(announcement(null, before), '');
    assert.equal(announcement(before, counted), '');
    assert.equal(
        announcement(before, [job(2, '502', 'downloading'), job(1, '501', 'done')]),
        'Publication 502 is downloading. Publication 501 is loaded.'
    );
    assert.equal(announcement([], [job(1, '501', 'failed')]), 'Publication 501 failed to load.');
});

const list = [
    { number: '501', title: 'Dependents, Standard Deduction, and Filing Information' },
    { number: '502', title: 'Medical and Dental Expenses' },
    { number: '590-A', title: 'Contributions to Individual Retirement Arrangements (IRAs)' },
    { number: '590-B', title: 'Distributions from Individual Retirement Arrangements (IRAs)' }
];
const filtered = (query) => filterCatalog(list, query).map(({ number }) => number);

test('the filter takes a number, or the start of one', () => {
    assert.deepEqual(filtered('502'), ['502']);
    assert.deepEqual(filtered(' 50 '), ['501', '502']);
    assert.deepEqual(filtered('590'), ['590-A', '590-B']);
    assert.deepEqual(filtered('590a'), ['590-A']);
    assert.deepEqual(filtered('590-b'), ['590-B']);
    assert.deepEqual(filtered('Publication 501'), ['501']);
    assert.deepEqual(filtered('pub. 502'), ['502']);
});

test('the filter takes words of the title, in any case and order', () => {
    assert.deepEqual(filtered('DENTAL'), ['502']);
    assert.deepEqual(filtered('retirement contrib'), ['590-A']);
    assert.deepEqual(filtered('dental retirement'), []);
});

test('an empty filter keeps everything', () => {
    assert.deepEqual(filtered('  '), ['501', '502', '590-A', '590-B']);
});
