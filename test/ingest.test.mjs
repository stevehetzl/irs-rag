import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ingest, readArguments } from '../lib/ingest.ts';
import publications from '../publications.json' with { type: 'json' };

const fixture = readFileSync(new URL('fixtures/publication.html', import.meta.url), 'utf8');

const source = (number) => ({ number, url: `https://www.irs.gov/publications/p${number}` });

const page = (number) => new Response(fixture.replaceAll('999', number));

/** A fake of irs.gov. `answers` maps a publication's number to what happens instead of its page. */
function fakeFetch(answers = {}) {
    const requests = [];
    const fetch = async (url, init) => {
        requests.push({ url, ...init });
        const number = url.split('/p').at(-1);
        return answers[number] ? answers[number](init) : page(number);
    };
    return { fetch, requests };
}

/** A fake embedder and store. The store starts with old passages for each of `old`. */
function fakeLoad({ old = [], embedError, storeError } = {}) {
    const stored = new Map(old.map((number) => [number, 'old passages']));
    const embedded = [];
    return {
        stored,
        embedded,
        embedder: {
            model: 'made-up-model',
            async embedDocuments(texts) {
                if (embedError) throw embedError;
                embedded.push(texts);
                return texts.map((_, index) => [index]);
            }
        },
        store: {
            async replacePublication(passages, embeddings, model) {
                if (storeError) throw storeError;
                stored.set(passages[0].publication, { passages, embeddings, model });
            }
        }
    };
}

test('publications.json has the starting set, each at its address', () => {
    assert.deepEqual(publications, ['17', '501', '502', '503', '596'].map(source));
});

test('a full load downloads, embeds and stores every publication, one at a time', async () => {
    const events = [];
    const load = fakeLoad();
    const { fetch, requests } = fakeFetch();
    const outcomes = await ingest({
        publications,
        fetch: (url, init) => {
            events.push(`fetch ${url.split('/').at(-1)}`);
            return fetch(url, init);
        },
        load,
        report: ({ number }) => events.push(`done p${number}`)
    });

    assert.deepEqual(
        events,
        publications.flatMap(({ number }) => [`fetch p${number}`, `done p${number}`])
    );
    assert.deepEqual(
        [...load.stored.keys()],
        publications.map(({ number }) => number)
    );
    for (const [index, outcome] of outcomes.entries()) {
        const { number, url } = publications[index];
        const { passages, embeddings, model } = load.stored.get(number);
        assert.deepEqual(outcome, {
            number,
            ok: true,
            title: 'A Made-up Publication',
            taxYear: 2025,
            sections: 6,
            passages: passages.length
        });
        assert.equal(model, 'made-up-model');
        assert.equal(embeddings.length, passages.length);
        assert.ok(passages.every((passage) => passage.url.startsWith(url)));
    }

    const [{ headers, redirect, signal }] = requests;
    assert.deepEqual(headers, { 'User-Agent': 'Mozilla/5.0 (compatible; publication-loader/1.0)' });
    assert.equal(redirect, 'manual');
    assert.ok(signal instanceof AbortSignal);
});

test('headings are embedded with the text, and the stored text is unchanged', async () => {
    const load = fakeLoad();
    await ingest({ publications: [source('501')], fetch: fakeFetch().fetch, load });
    const { passages } = load.stored.get('501');
    const [texts] = load.embedded;
    const students = passages.findIndex(({ headings }) => headings.at(-1) === 'Students');
    assert.equal(passages[students].text, 'A student is treated the same way.');
    assert.equal(texts[students], 'Who Must File > Dependents > Students\n\nA student is treated the same way.');
    // Before the first heading there is none to add
    assert.equal(texts[0], passages[0].text);
});

test('publications can be chosen by number', () => {
    const chosen = (...args) => readArguments(args, publications).chosen.map(({ number }) => number);
    assert.deepEqual(chosen(), ['17', '501', '502', '503', '596']);
    assert.deepEqual(chosen('501', '502'), ['501', '502']);
    assert.deepEqual(chosen('502', '17', '502'), ['17', '502']);
    assert.deepEqual(chosen('--dry-run', '596'), ['596']);
    assert.equal(readArguments(['501'], publications).dryRun, false);
    assert.equal(readArguments(['501', '--dry-run'], publications).dryRun, true);
});

test('an unknown number or option is an error', () => {
    for (const arg of ['999', '--dryrun', 'p501', '']) {
        assert.throws(() => readArguments(['501', arg], publications), /Unknown argument/, arg);
    }
});

test('a dry run downloads, parses and chunks, with nothing to embed or store it', async () => {
    const { fetch, requests } = fakeFetch();
    const [outcome] = await ingest({ publications: [source('501')], fetch });
    assert.equal(requests.length, 1);
    assert.equal(outcome.ok, true);
    assert.equal(outcome.sections, 6);
    assert.ok(outcome.passages > 0);
});

test('an address outside the publications of www.irs.gov is refused and never fetched', async () => {
    const refused = [
        'http://www.irs.gov/publications/p501',
        'https://irs.gov/publications/p501',
        'https://www.irs.gov.example.com/publications/p501',
        'https://example.com/https://www.irs.gov/publications/p501',
        'https://someone@www.irs.gov/publications/p501',
        'https://www.irs.gov:8443/publications/p501',
        'https://www.irs.gov/publications/../forms/p501',
        'https://www.irs.gov/publications/%2e%2e/forms/p501',
        'file:///etc/passwd',
        'not an address'
    ];
    for (const url of refused) {
        const load = fakeLoad({ old: ['501'] });
        const { fetch, requests } = fakeFetch();
        const [outcome] = await ingest({ publications: [{ number: '501', url }], fetch, load });
        assert.match(outcome.error, /Refused to download/, url);
        assert.equal(requests.length, 0, url);
        assert.equal(load.stored.get('501'), 'old passages');
    }
});

/** Ways a download goes wrong, each with what is said about it. */
const DOWNLOAD_FAILURES = [
    [() => new Response('Server error', { status: 500 }), /status 500/],
    [() => new Response(null, { status: 301, headers: { Location: 'https://example.com/' } }), /status 301/],
    [() => Promise.reject(new TypeError('fetch failed')), /the connection failed/],
    // The connection drops partway through the page
    [
        () => new Response(new ReadableStream({ start: (stream) => stream.error(new Error('reset')) })),
        /the connection failed/
    ],
    [() => new Response('<html><body><h1>Page Not Found</h1></body></html>'), /No title found/]
];

test('a failed download or embedding never replaces stored passages', async () => {
    for (const [answer, message] of DOWNLOAD_FAILURES) {
        const load = fakeLoad({ old: ['501'] });
        const { fetch } = fakeFetch({ 501: answer });
        const [outcome] = await ingest({ publications: [source('501')], fetch, load });
        assert.match(outcome.error, message);
        assert.equal(load.stored.get('501'), 'old passages');
        assert.equal(load.embedded.length, 0);
    }

    const load = fakeLoad({ old: ['501'], embedError: new Error('Embedding failed') });
    const [outcome] = await ingest({ publications: [source('501')], fetch: fakeFetch().fetch, load });
    assert.deepEqual(outcome, { number: '501', ok: false, error: 'Embedding failed' });
    assert.equal(load.stored.get('501'), 'old passages');
});

test('a download that takes too long is given up on', async () => {
    const load = fakeLoad({ old: ['501'] });
    // Answers only when told to stop. The timer keeps the test running meanwhile.
    const hang = ({ signal }) =>
        new Promise((resolve, reject) => {
            const timer = setTimeout(() => resolve(page('501')), 5000);
            signal.addEventListener('abort', () => {
                clearTimeout(timer);
                reject(signal.reason);
            });
        });
    const [outcome] = await ingest({
        publications: [source('501')],
        fetch: fakeFetch({ 501: hang }).fetch,
        load,
        timeoutMs: 10
    });
    assert.match(outcome.error, /it took too long/);
    assert.equal(load.stored.get('501'), 'old passages');
});

test("one publication failing doesn't stop the others", async () => {
    const chosen = ['501', '502', '503'].map(source);
    const answer = () => new Response('Not found', { status: 404 });
    const load = fakeLoad({ old: ['501', '502', '503'] });
    const outcomes = await ingest({ publications: chosen, fetch: fakeFetch({ 502: answer }).fetch, load });

    assert.deepEqual(
        outcomes.map(({ ok }) => ok),
        [true, false, true]
    );
    assert.equal(load.stored.get('502'), 'old passages');
    for (const number of ['501', '503']) assert.ok(load.stored.get(number).passages.length);
});

test('a database error is reported by its code, without what it says', async () => {
    const storeError = Object.assign(new Error('password authentication failed for user "made-up-user"'), {
        code: '28P01'
    });
    const [outcome] = await ingest({
        publications: [source('501')],
        fetch: fakeFetch().fetch,
        load: fakeLoad({ storeError })
    });
    assert.match(outcome.error, /Could not store the passages \(28P01\)/);
    assert.doesNotMatch(outcome.error, /made-up-user/);
});

const SCRIPT = fileURLToPath(new URL('../scripts/ingest.mjs', import.meta.url));
const FAKE_FETCH = new URL('fixtures/fake-fetch.mjs', import.meta.url).href;

/** Runs the command with no network, and by default with no key or connection string. */
const run = (args, env) =>
    spawnSync(process.execPath, ['--import', FAKE_FETCH, SCRIPT, ...args], {
        env: { ...process.env, VOYAGE_API_KEY: '', DATABASE_URL: '', FAKE_MISSING: '', ...env },
        encoding: 'utf8'
    });

test('ingest --dry-run needs no keys and prints each publication', () => {
    const { status, stdout, stderr } = run(['--dry-run', '501', '502']);
    assert.equal(status, 0, stderr);
    for (const number of ['501', '502']) {
        assert.match(
            stdout,
            new RegExp(`Publication ${number}: A Made-up Publication \\(tax year 2025\\), 6 sections, \\d+ passages`)
        );
    }
    assert.doesNotMatch(stdout, /Publication 503/);
});

test('ingest exits with an error when a publication fails, after loading the others', () => {
    const { status, stdout, stderr } = run(['--dry-run'], { FAKE_MISSING: '502' });
    assert.equal(status, 1);
    assert.match(stderr, /Publication 502 failed: .*status 404/);
    assert.match(stderr, /1 of 5 publications failed/);
    assert.match(stdout, /Publication 596: /);
});

test('ingest without the key and the connection string says to set them', () => {
    const { status, stdout, stderr } = run([]);
    assert.equal(status, 1);
    assert.match(stderr, /Set VOYAGE_API_KEY and DATABASE_URL/);
    assert.equal(stdout, '');
});

test('ingest never prints the key or the connection string', () => {
    // Malformed, so it fails before anything goes on the network. Node's error for it holds the string.
    const { status, stdout, stderr } = run(['501'], {
        VOYAGE_API_KEY: 'made-up-key',
        DATABASE_URL: 'postgres://made-up-user:made-up-pass@[made-up-host'
    });
    assert.equal(status, 1);
    assert.match(stderr, /Could not store the passages \(ERR_INVALID_URL\)/);
    assert.doesNotMatch(stdout + stderr, /made-up-(key|user|pass|host)/);
});
