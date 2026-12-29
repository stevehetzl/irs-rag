// The owner's page's requests, with a faked fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    FAILED_MESSAGE,
    SIGNED_OUT_MESSAGE,
    UNREACHABLE_MESSAGE,
    markSeen,
    readJobs,
    readPublications,
    removeLoaded,
    startLoad
} from '../lib/documents-client.ts';

/** A fetch that gives this reply and records what it was asked. */
function fakeFetch(body, init) {
    const calls = [];
    const fetch = async (path, request) => {
        calls.push({ path, ...request });
        return typeof body === 'string' ? new Response(body, init) : Response.json(body, init);
    };
    return { fetch, calls };
}

test('the jobs come with the time the server says it is', async () => {
    const { fetch, calls } = fakeFetch({ jobs: [] }, { headers: { date: 'Thu, 01 Jan 2026 00:00:00 GMT' } });
    assert.deepEqual(await readJobs(fetch), { ok: true, value: { jobs: [], now: Date.UTC(2026, 0, 1) } });
    assert.equal(calls[0].path, '/api/jobs');
});

test('a load is posted and a removal deleted', async () => {
    const { fetch, calls } = fakeFetch({}, { status: 202 });
    assert.equal((await startLoad('501', fetch)).ok, true);
    assert.equal((await removeLoaded('590-A', fetch)).ok, true);
    assert.equal(calls[0].method, 'POST');
    assert.deepEqual(JSON.parse(calls[0].body), { publication: '501' });
    assert.equal(calls[1].method, 'DELETE');
    assert.equal(calls[1].path, '/api/publications/590-A');
});

test('the jobs that were seen are posted', async () => {
    const { fetch, calls } = fakeFetch({});
    assert.equal((await markSeen([3, 2], fetch)).ok, true);
    assert.equal(calls[0].path, '/api/jobs/seen');
    assert.equal(calls[0].method, 'POST');
    assert.deepEqual(JSON.parse(calls[0].body), { ids: [3, 2] });
});

test('a failure says what the server said, or else something plain', async () => {
    const said = fakeFetch({ error: 'That publication is waiting.' }, { status: 409 });
    assert.deepEqual(await removeLoaded('501', said.fetch), {
        ok: false,
        signedOut: false,
        message: 'That publication is waiting.'
    });
    const page = fakeFetch('<html>Made-up error page</html>', { status: 500 });
    assert.equal((await readPublications(page.fetch)).message, FAILED_MESSAGE);
    assert.equal((await readPublications(fakeFetch({}).fetch)).message, FAILED_MESSAGE);
    const unreachable = await startLoad('501', async () => {
        throw new Error('offline');
    });
    assert.equal(unreachable.message, UNREACHABLE_MESSAGE);
});

test('a session that ended is told apart', async () => {
    const { fetch } = fakeFetch({ error: 'Sign in as the owner first.' }, { status: 401 });
    assert.deepEqual(await readJobs(fetch), { ok: false, signedOut: true, message: SIGNED_OUT_MESSAGE });
});
