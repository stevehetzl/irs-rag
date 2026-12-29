// When the jobs are read, with a clock that the test moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POLL_MS, createPoller } from '../lib/job-poller.ts';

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
