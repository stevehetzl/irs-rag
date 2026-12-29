// When the jobs are read, with a clock that the test moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POLL_MS, createPoller, createWatcher } from '../lib/job-poller.ts';

/** Lets what was started run as far as it can. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A poller whose reads say `more`, with a tab that can be hidden. */
function setup(t, { more = true } = {}) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const tab = { hidden: false, more, reads: 0 };
    const poller = createPoller({
        read: async () => {
            tab.reads++;
            return tab.more;
        },
        hidden: () => tab.hidden
    });
    const wait = async (ms = POLL_MS) => {
        t.mock.timers.tick(ms);
        await settle();
    };
    return { tab, poller, wait };
}

test('the jobs are read about once a second while one is unfinished, and not after', async (t) => {
    const { tab, poller, wait } = setup(t);
    assert.equal(POLL_MS, 1000);
    poller.poke();
    await settle();
    assert.equal(tab.reads, 1);
    await wait(POLL_MS - 1);
    assert.equal(tab.reads, 1);
    await wait(1);
    assert.equal(tab.reads, 2);
    tab.more = false;
    await wait();
    await wait();
    await wait();
    assert.equal(tab.reads, 3);
});

test('nothing is read while the tab is hidden, and showing it reads at once', async (t) => {
    const { tab, poller, wait } = setup(t);
    poller.poke();
    await settle();
    tab.hidden = true;
    poller.visibilityChanged();
    poller.poke();
    await wait(10 * POLL_MS);
    assert.equal(tab.reads, 1);
    tab.hidden = false;
    poller.visibilityChanged();
    await settle();
    assert.equal(tab.reads, 2);
    await wait();
    assert.equal(tab.reads, 3);
});

test('a poke during a read makes one more read after it, never two at once', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const pending = [];
    const poller = createPoller({
        read: () => new Promise((resolve) => pending.push(resolve)),
        hidden: () => false
    });
    poller.poke();
    poller.poke();
    poller.poke();
    assert.equal(pending.length, 1);
    pending[0](false);
    await settle();
    assert.equal(pending.length, 2);
    pending[1](false);
    await settle();
    t.mock.timers.tick(10 * POLL_MS);
    await settle();
    assert.equal(pending.length, 2);
});

test('a stopped poller reads no more', async (t) => {
    const { tab, poller, wait } = setup(t);
    poller.poke();
    await settle();
    poller.stop();
    poller.poke();
    await wait(10 * POLL_MS);
    assert.equal(tab.reads, 1);
});

/** A watcher with a delay that can be changed, and a tab that can be hidden. */
function watch(t) {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const tab = { hidden: false, delay: 60_000, reads: 0 };
    const watcher = createWatcher({
        read: async () => void tab.reads++,
        delay: () => tab.delay,
        hidden: () => tab.hidden
    });
    const wait = async (ms) => {
        t.mock.timers.tick(ms);
        await settle();
    };
    const hide = (hidden) => {
        tab.hidden = hidden;
        watcher.replan();
    };
    return { tab, watcher, wait, hide };
}

test('a watcher reads at once, and then only when the delay has passed', async (t) => {
    const { tab, watcher, wait } = watch(t);
    watcher.poke();
    await settle();
    assert.equal(tab.reads, 1);
    await wait(59_999);
    assert.equal(tab.reads, 1);
    await wait(1);
    assert.equal(tab.reads, 2);
});

test('a watcher reads nothing while the tab is hidden, and showing it often reads no more often', async (t) => {
    const { tab, watcher, wait, hide } = watch(t);
    watcher.poke();
    await settle();
    hide(true);
    watcher.poke();
    await wait(120_000);
    assert.equal(tab.reads, 1);
    // A reading is due by now
    hide(false);
    await wait(0);
    assert.equal(tab.reads, 2);
    for (let count = 0; count < 5; count++) {
        hide(true);
        await wait(1000);
        hide(false);
        await wait(0);
    }
    assert.equal(tab.reads, 2);
    await wait(55_000);
    assert.equal(tab.reads, 3);
});

test('a changed delay counts from the last reading', async (t) => {
    const { tab, watcher, wait } = watch(t);
    watcher.poke();
    await settle();
    await wait(5000);
    tab.delay = 10_000;
    watcher.replan();
    await wait(4999);
    assert.equal(tab.reads, 1);
    await wait(1);
    assert.equal(tab.reads, 2);
});

test('a poke during a watcher’s read makes one more after it, and a stopped one reads no more', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const pending = [];
    const watcher = createWatcher({
        read: () => new Promise((resolve) => pending.push(resolve)),
        delay: () => 1000,
        hidden: () => false
    });
    watcher.poke();
    watcher.poke();
    watcher.replan();
    watcher.poke();
    assert.equal(pending.length, 1);
    pending[0]();
    await settle();
    assert.equal(pending.length, 2);
    watcher.stop();
    pending[1]();
    await settle();
    watcher.poke();
    t.mock.timers.tick(10_000);
    await settle();
    assert.equal(pending.length, 2);
});
