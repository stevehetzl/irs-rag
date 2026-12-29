// The owner's routes' logic, with the jobs in memory and the run of them faked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listJobs, listPublications, removePublication, runJobs, seeJobs, startJob } from '../lib/load-api.ts';
import { runWaiting } from '../lib/load-job.ts';
import { createRunToken, createSession, RUN_TOKEN_SECONDS } from '../lib/session.ts';
import { fakeJobs } from './fixtures/fake-jobs.mjs';
import { readFileSync } from 'node:fs';
import catalog from '../catalog.json' with { type: 'json' };

const config = { sessionSecret: 'made-up-session-secret-of-32-characters-or-more', ownerId: 1001 };
const owner = `session=${createSession('made-up-owner', config)}`;
const SITE = 'https://example.com';

/** A request as the owner's own page sends it, unless other headers are given. */
function request(method, { cookie = owner, origin = SITE, body } = {}) {
    const headers = { host: 'example.com' };
    if (cookie) headers.cookie = cookie;
    if (origin) headers.origin = origin;
    return new Request(`${SITE}/api`, { method, headers, body });
}

const start = (publication, options) => request('POST', { body: JSON.stringify({ publication }), ...options });

const see = (ids, options) => request('POST', { body: JSON.stringify({ ids }), ...options });

/** The routes over jobs in memory. `deferred` holds the tasks that were left for after the reply. */
function fakeApi({ work = async () => false, connect } = {}) {
    const jobs = fakeJobs();
    const deferred = [];
    const logged = [];
    let connects = 0;
    const api = {
        config,
        catalog,
        connect: () => {
            connects++;
            return connect ? connect() : { jobs, work, publications: async () => [] };
        },
        log: (message) => logged.push(message)
    };
    return {
        api,
        jobs,
        deferred,
        logged,
        defer: (task) => deferred.push(task),
        get connects() {
            return connects;
        }
    };
}

/** Each of the owner's routes, called with a request made from the options. */
const ROUTES = {
    'start a job': ({ api, defer }, options) => startJob(start('501', options), api, defer),
    'list the jobs': ({ api, defer }, options) => listJobs(request('GET', options), api, defer),
    'remove a publication': ({ api }, options) => removePublication(request('DELETE', options), '501', api),
    'list the publications': ({ api }, options) => listPublications(request('GET', options), api),
    'mark jobs as seen': ({ api }, options) => seeJobs(see([1], options), api)
};

const otherKey = { ...config, sessionSecret: 'another-secret-of-32-characters-or-more' };
const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
const NOT_THE_OWNER = [
    null,
    'session=forged',
    `session=${createSession('made-up-owner', otherKey)}`,
    `session=${createSession('made-up-owner', config, eightDaysAgo)}`,
    `session=${createSession('made-up-owner', { ...config, ownerId: 2002 })}`
];

test('every route refuses a visitor and a forged session, before connecting', async () => {
    for (const [name, call] of Object.entries(ROUTES)) {
        for (const cookie of NOT_THE_OWNER) {
            const fake = fakeApi();
            const response = await call(fake, { cookie });
            assert.equal(response.status, 401, `${name} with ${cookie}`);
            assert.equal(fake.connects, 0);
            assert.equal(fake.deferred.length, 0);
        }
    }
});

test('a route that changes something refuses a request from another origin, or with none', async () => {
    for (const name of ['start a job', 'remove a publication', 'mark jobs as seen']) {
        for (const origin of [null, 'null', 'https://example.org', 'https://example.com.example.org']) {
            const fake = fakeApi();
            const response = await ROUTES[name](fake, { origin });
            assert.equal(response.status, 403, `${name} from ${origin}`);
            assert.equal(fake.connects, 0);
        }
    }
    // Listing changes nothing, and a browser sends no origin with a GET to its own site
    assert.equal((await ROUTES['list the jobs'](fakeApi(), { origin: null })).status, 200);
});

test('with sign-in not set up, every route is a 404', async () => {
    for (const call of Object.values(ROUTES)) {
        const fake = fakeApi();
        fake.api.config = null;
        assert.equal((await call(fake)).status, 404);
        assert.equal(fake.connects, 0);
    }
});

test('a start answers at once with a waiting job, and leaves the work for after', async () => {
    let ran = 0;
    const fake = fakeApi({ work: async () => void ran++ });
    const response = await startJob(start('501'), fake.api, fake.defer);

    assert.equal(response.status, 202);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { job } = await response.json();
    assert.equal(job.publication, '501');
    assert.equal(job.status, 'waiting');
    assert.equal(ran, 0);
    await Promise.all(fake.deferred.map((task) => task()));
    assert.equal(ran, 1);
});

test('two starts at once run one after the other', async () => {
    const fixture = readFileSync(new URL('fixtures/publication.html', import.meta.url), 'utf8');
    const stored = [];
    const fake = fakeApi();
    const loader = {
        jobs: fake.jobs,
        catalog,
        fetch: async (url) => new Response(fixture.replaceAll('999', url.split('/p').at(-1))),
        embedder: { model: 'made-up-model', embedDocuments: async (texts) => texts.map(() => [0]) },
        store: { replacePublication: async (passages) => void stored.push(passages[0].publication) }
    };
    fake.api.connect = () => ({ jobs: fake.jobs, work: () => runWaiting(loader) });

    await Promise.all(['501', '502'].map((number) => startJob(start(number), fake.api, fake.defer)));
    await Promise.all(fake.deferred.map((task) => task()));

    assert.deepEqual(stored, ['501', '502']);
    const second = fake.jobs.history.findIndex((line) => line.startsWith('502'));
    assert.ok(fake.jobs.history.slice(second).every((line) => line.startsWith('502')));
    assert.match(fake.jobs.history[second - 1], /^501 done/);
});

test('a second start of a publication that is waiting gets the same job', async () => {
    const fake = fakeApi();
    const replies = [];
    for (let count = 0; count < 2; count++) {
        replies.push(await (await startJob(start('501'), fake.api, fake.defer)).json());
    }
    assert.equal(replies[0].job.id, replies[1].job.id);
    assert.equal(fake.jobs.rows.length, 1);
});

test('a publication that is not on the list is refused before connecting', async () => {
    const bodies = [
        { publication: '999' },
        { publication: 501 },
        { publication: ['501'] },
        { publication: 'https://example.com/p501' },
        { url: 'https://www.irs.gov/publications/p501' },
        null
    ];
    for (const body of bodies) {
        const fake = fakeApi();
        const response = await startJob(request('POST', { body: JSON.stringify(body) }), fake.api, fake.defer);
        assert.equal(response.status, 400, JSON.stringify(body));
        assert.deepEqual(await response.json(), { error: 'That publication is not on the list.' });
        assert.equal(fake.connects, 0);
    }
    const fake = fakeApi();
    assert.equal((await startJob(request('POST', { body: 'nonsense' }), fake.api, fake.defer)).status, 400);
    assert.equal((await removePublication(request('DELETE'), '999', fake.api)).status, 404);
    assert.equal(fake.connects, 0);
});

test('listing starts a job that was left waiting, and only then', async () => {
    const fake = fakeApi();
    const list = async () => {
        fake.deferred.length = 0;
        const response = await listJobs(request('GET'), fake.api, fake.defer);
        return { jobs: (await response.json()).jobs, deferred: fake.deferred.length };
    };
    assert.deepEqual(await list(), { jobs: [], deferred: 0 });
    await fake.jobs.create('501');
    await fake.jobs.create('502');
    assert.equal((await list()).deferred, 1);
    await fake.jobs.claim();
    const running = await list();
    assert.equal(running.deferred, 0);
    assert.deepEqual(
        running.jobs.map(({ publication, status }) => `${publication} ${status}`),
        ['502 waiting', '501 downloading']
    );
});

test('a publication is removed, unless it is waiting or being loaded', async () => {
    const fake = fakeApi();
    const removed = await removePublication(request('DELETE'), '501', fake.api);
    assert.equal(removed.status, 200);
    assert.deepEqual(await removed.json(), { removed: 3 });

    await fake.jobs.create('501');
    const busy = await removePublication(request('DELETE'), '501', fake.api);
    assert.equal(busy.status, 409);
});

test('finished jobs are marked as seen, and stay so in the list', async () => {
    const fake = fakeApi();
    await fake.jobs.create('501');
    await fake.jobs.claim();
    await fake.jobs.finish(1, null);
    await fake.jobs.create('502');

    const response = await seeJobs(see([1, 2]), fake.api);
    assert.equal(response.status, 200);
    const { jobs } = await (await listJobs(request('GET'), fake.api, fake.defer)).json();
    assert.deepEqual(
        jobs.map(({ publication, seen }) => `${publication} ${seen}`),
        ['502 false', '501 true']
    );
});

test('what is not a list of ids is refused before connecting', async () => {
    const tooMany = Array.from({ length: 101 }, (_, index) => index + 1);
    for (const ids of [undefined, null, 1, [], ['1'], [0], [1.5], [-1], [2 ** 31], [1, null], tooMany]) {
        const fake = fakeApi();
        assert.equal((await seeJobs(see(ids), fake.api)).status, 400, JSON.stringify(ids));
        assert.equal(fake.connects, 0);
    }
    const fake = fakeApi();
    assert.equal((await seeJobs(request('POST', { body: 'nonsense' }), fake.api)).status, 400);
    assert.equal(fake.connects, 0);
});

test('with no key to embed with, a start says so and makes no job', async () => {
    const fake = fakeApi({ work: null });
    const response = await startJob(start('501'), fake.api, fake.defer);
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /VOYAGE_API_KEY/);
    assert.equal(fake.jobs.rows.length, 0);
    assert.equal((await listJobs(request('GET'), fake.api, fake.defer)).status, 200);
});

test('an error is shown and logged without what it says, and a missing table says what to run', async () => {
    const cases = [
        [{ code: '42P01' }, /npm run db:setup/],
        [{ code: '28P01' }, /could not be done right now/],
        [{}, /could not be done right now/]
    ];
    for (const [properties, message] of cases) {
        for (const call of Object.values(ROUTES)) {
            const fake = fakeApi({
                connect: () => {
                    const text = 'postgres://made-up-user:made-up-pass@made-up-host and made-up-key';
                    throw Object.assign(new Error(text), properties);
                }
            });
            const response = await call(fake);
            assert.equal(response.status, 503);
            const { error } = await response.json();
            assert.match(error, message);
            assert.equal(fake.logged.length, 1);
            assert.doesNotMatch(error + fake.logged.join(), /made-up-(key|user|pass|host)/);
        }
    }
});

/** A request for a further run, as the app sends it to itself, unless another header is given. */
const run = (authorization = `Bearer ${createRunToken(config)}`) =>
    new Request(`${SITE}/api/jobs/run`, { method: 'POST', headers: authorization ? { authorization } : {} });

/**
 * The routes over runs that have time for one job each, where what the app sends itself reaches
 * `runJobs`. `drain` does what was left for after each reply, as the host would with no page open.
 */
function chainedApi() {
    const fixture = readFileSync(new URL('fixtures/publication.html', import.meta.url), 'utf8');
    const stored = [];
    const calls = [];
    const fake = fakeApi();
    const loader = {
        jobs: fake.jobs,
        catalog,
        fetch: async (url) => new Response(fixture.replaceAll('999', url.split('/p').at(-1))),
        embedder: { model: 'made-up-model', embedDocuments: async (texts) => texts.map(() => [0]) },
        store: { replacePublication: async (passages) => void stored.push(passages[0].publication) },
        claimWindowMs: 0
    };
    fake.api.connect = () => ({ jobs: fake.jobs, work: () => runWaiting(loader) });
    fake.api.fetch = async (url, init) => {
        calls.push({ url: String(url), init });
        return runJobs(new Request(url, init), fake.api, fake.defer);
    };
    const drain = async () => {
        while (fake.deferred.length) await fake.deferred.shift()();
    };
    return { ...fake, stored, calls, drain };
}

test('publications chosen together all load with no page open', async () => {
    const chain = chainedApi();
    const numbers = ['501', '502', '503', '504'];
    // The page sends its requests and is closed: nothing lists the jobs after this
    for (const number of numbers) await startJob(start(number), chain.api, chain.defer);
    await chain.drain();

    assert.deepEqual(chain.stored, numbers);
    assert.deepEqual(
        chain.jobs.rows.map(({ status }) => status),
        ['done', 'done', 'done', 'done']
    );
    // One request between each run and the next, and none after the last
    assert.equal(chain.calls.length, numbers.length - 1);
    for (const { url, init } of chain.calls) {
        assert.equal(url, `${SITE}/api/jobs/run`);
        assert.equal(init.method, 'POST');
        assert.equal(init.redirect, 'manual');
        assert.match(init.headers.authorization, /^Bearer \d+\.[\w-]+$/);
    }
    assert.deepEqual(chain.logged, []);
});

test('a run that listing started hands the rest on too', async () => {
    const chain = chainedApi();
    for (const number of ['501', '502']) await chain.jobs.create(number);
    await listJobs(request('GET'), chain.api, chain.defer);
    await chain.drain();
    assert.deepEqual(chain.stored, ['501', '502']);
    assert.equal(chain.calls.length, 1);
});

test('when the next run can’t be asked for, the job waits and only the status is logged', async () => {
    const cases = [
        [async () => new Response('made-up-host', { status: 508 }), 'Could not hand the loads on (status 508)'],
        [
            async () => {
                throw new Error('could not reach made-up-host');
            },
            'Could not hand the loads on (no reply)'
        ]
    ];
    for (const [fetch, message] of cases) {
        const chain = chainedApi();
        chain.api.fetch = fetch;
        for (const number of ['501', '502']) await startJob(start(number), chain.api, chain.defer);
        // Only the first one's task: the second's would take the job that is left
        await chain.deferred.shift()();
        assert.deepEqual(chain.logged, [message]);
        assert.equal(chain.jobs.rows[1].status, 'waiting');
    }
});

test('only a fresh token that the app signed asks for a run', async () => {
    const past = Date.now() - (RUN_TOKEN_SECONDS + 1) * 1000;
    const token = createRunToken(config);
    const refused = [
        null,
        token,
        'Bearer forged',
        `Bearer ${createRunToken(otherKey)}`,
        `Bearer ${createRunToken(config, past)}`,
        // A later end than was signed
        `Bearer ${token.replace(/^\d+/, (expires) => Number(expires) + 1000)}`,
        `Bearer ${token}.more`,
        `Bearer ${createSession('made-up-owner', config)}`
    ];
    for (const authorization of refused) {
        const fake = fakeApi();
        const response = await runJobs(run(authorization), fake.api, fake.defer);
        assert.equal(response.status, 401, String(authorization));
        assert.equal(fake.connects, 0);
        assert.equal(fake.deferred.length, 0);
    }
    // Nor does the owner's session cookie, so no page can ask for one
    const fake = fakeApi();
    assert.equal((await runJobs(request('POST'), fake.api, fake.defer)).status, 401);
    // And a run token is no session
    const listed = await listJobs(request('GET', { cookie: `session=${token}` }), fake.api, fake.defer);
    assert.equal(listed.status, 401);
});

test('a run that is asked for is answered at once, with the work left for after', async () => {
    let ran = 0;
    const fake = fakeApi({
        work: async () => {
            ran++;
            return false;
        }
    });
    const response = await runJobs(run(), fake.api, fake.defer);
    assert.equal(response.status, 202);
    assert.equal(ran, 0);
    await Promise.all(fake.deferred.map((task) => task()));
    assert.equal(ran, 1);
});

test('a run can’t be asked for with sign-in or the embedding key not set up', async () => {
    const off = fakeApi();
    off.api.config = null;
    assert.equal((await runJobs(run(), off.api, off.defer)).status, 404);
    assert.equal(off.connects, 0);

    const keyless = fakeApi({ work: null });
    assert.equal((await runJobs(run(), keyless.api, keyless.defer)).status, 503);
    assert.equal(keyless.deferred.length, 0);
});
