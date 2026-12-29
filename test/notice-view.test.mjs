// What the bell, the drawer and the short messages show: the counting, the order and the wording.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    BUSY_POLL_MS,
    IDLE_POLL_MS,
    OPEN_POLL_MS,
    agoLabel,
    bellLabel,
    canRetry,
    drawerJobs,
    newlyFinished,
    outcomeOf,
    pollDelay,
    toastText,
    unseenIds
} from '../lib/notice-view.ts';

const at = (seconds) => new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();

const job = (id, status, fields) => ({
    id,
    publication: '501',
    status,
    done: 0,
    total: 0,
    error: status === 'failed' ? 'Made-up error.' : null,
    createdAt: at(0),
    finishedAt: status === 'done' || status === 'failed' ? at(24) : null,
    seen: false,
    ...fields
});

const ids = (jobs) => jobs.map(({ id }) => id);

test('the finished jobs not seen yet are counted', () => {
    const jobs = [
        job(5, 'waiting'),
        job(4, 'embedding'),
        job(3, 'done'),
        job(2, 'failed'),
        job(1, 'done', { seen: true })
    ];
    assert.deepEqual(unseenIds(jobs), [3, 2]);
    // Those marked here count as seen, also when an earlier reading says otherwise
    assert.deepEqual(unseenIds(jobs, new Set([3])), [2]);
    assert.deepEqual(unseenIds([]), []);
});

test('the bell says how many are new', () => {
    assert.equal(bellLabel(0), 'Notifications');
    assert.equal(bellLabel(2), 'Notifications, 2 new');
});

test('the running job is first, then those waiting in turn, then the finished, latest first', () => {
    const jobs = [
        job(6, 'waiting'),
        job(5, 'waiting'),
        job(4, 'done', { finishedAt: at(10) }),
        job(3, 'storing'),
        job(2, 'failed', { finishedAt: at(50) }),
        job(1, 'done', { finishedAt: at(10) })
    ];
    assert.deepEqual(ids(drawerJobs(jobs)), [3, 5, 6, 2, 4, 1]);
    // The list given is left as it is
    assert.deepEqual(ids(jobs), [6, 5, 4, 3, 2, 1]);
});

test('a job that finished since the last reading is told apart, and none on the first', () => {
    const before = [job(2, 'embedding'), job(1, 'done')];
    const after = [job(3, 'failed'), job(2, 'done'), job(1, 'done')];
    assert.deepEqual(newlyFinished(null, after), []);
    // Also the one that was made and finished between the two
    assert.deepEqual(ids(newlyFinished(before, after)), [3, 2]);
    assert.deepEqual(newlyFinished(after, after), []);
    assert.deepEqual(newlyFinished([], [job(1, 'waiting')]), []);
});

test('a finished job says what it loaded and how long it took, or what failed', () => {
    assert.equal(outcomeOf(job(1, 'done', { total: 841 })), 'Loaded 841 passages in 24 s');
    assert.equal(
        outcomeOf(job(1, 'done', { total: 1200, finishedAt: at(125) })),
        'Loaded 1,200 passages in 2 min 5 s'
    );
    assert.equal(outcomeOf(job(1, 'done', { total: 1 })), 'Loaded 1 passage in 24 s');
    assert.equal(outcomeOf(job(1, 'failed')), 'Made-up error.');
    assert.equal(outcomeOf(job(1, 'failed', { error: null })), 'The load failed.');
});

test('the short message names the publication', () => {
    assert.equal(toastText(job(1, 'done', { total: 841 })), 'Publication 501: Loaded 841 passages in 24 s');
    assert.equal(toastText(job(1, 'failed')), 'Publication 501 failed to load. Made-up error.');
});

test('how long ago is said in minutes, hours and days', () => {
    const after = (seconds) => agoLabel(at(0), Date.parse(at(seconds)));
    assert.equal(after(-5), 'just now');
    assert.equal(after(59), 'just now');
    assert.equal(after(60), '1 min ago');
    assert.equal(after(3599), '59 min ago');
    assert.equal(after(3600), '1 h ago');
    assert.equal(after(86_399), '23 h ago');
    assert.equal(after(86_400), '1 day ago');
    assert.equal(after(3 * 86_400), '3 days ago');
});

test('only a failure with no newer job of its publication can be tried again', () => {
    const jobs = [
        job(4, 'failed', { publication: '502' }),
        job(3, 'waiting'),
        job(2, 'failed'),
        job(1, 'failed', { publication: '17' })
    ];
    assert.deepEqual(
        jobs.map((each) => canRetry(each, jobs)),
        [true, false, false, true]
    );
    // Whatever order the list is in
    assert.equal(canRetry(jobs[2], [...jobs].reverse()), false);
    assert.equal(canRetry(job(1, 'done'), [job(1, 'done')]), false);
});

test('the jobs are read often only while one is unfinished, and once a minute with the drawer closed', () => {
    assert.equal(pollDelay([job(1, 'waiting')], false), BUSY_POLL_MS);
    assert.equal(pollDelay([job(1, 'embedding')], true), BUSY_POLL_MS);
    assert.equal(pollDelay([job(1, 'done')], true), OPEN_POLL_MS);
    assert.equal(pollDelay([job(1, 'done')], false), IDLE_POLL_MS);
    assert.equal(pollDelay([], false), IDLE_POLL_MS);
    assert.ok(IDLE_POLL_MS >= 60_000);
});
