import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import packageJson from '../package.json' with { type: 'json' };

const FAKE_FETCH = new URL('./fixtures/fake-fetch.mjs', import.meta.url).href;

// Runs an npm script's command in a folder of its own, so a real .env.local is never read
const run = (name, { envFile, args = [], nodeArgs = [] } = {}) => {
    const [, ...command] = packageJson.scripts[name].split(' ');
    const script = fileURLToPath(new URL(`../${command.pop()}`, import.meta.url));
    const folder = mkdtempSync(join(tmpdir(), 'irs-rag-'));
    // Deleted, not emptied: a variable that is set, even to nothing, wins over the file
    const env = { ...process.env, FAKE_MISSING: '' };
    delete env.DATABASE_URL;
    delete env.VOYAGE_API_KEY;
    try {
        if (envFile !== undefined) writeFileSync(join(folder, '.env.local'), envFile);
        return spawnSync(process.execPath, [...nodeArgs, ...command, script, ...args], {
            cwd: folder,
            env,
            encoding: 'utf8'
        });
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
};

test('db:setup reads DATABASE_URL from .env.local', () => {
    // Malformed, so it fails before anything goes on the network
    const envFile = 'DATABASE_URL=postgres://made-up-user:made-up-pass@[made-up-host\n';
    const { stderr } = run('db:setup', { envFile });
    assert.match(stderr, /ERR_INVALID_URL/);
});

test('ingest reads its variables from .env.local', () => {
    // Only the key, so it stops at the missing database before anything goes on the network
    const { stderr } = run('ingest', { envFile: 'VOYAGE_API_KEY=made-up-key\n' });
    assert.match(stderr, /Set DATABASE_URL, or use --dry-run/);
});

test('without .env.local the commands still name the missing variables', () => {
    const dbSetup = run('db:setup');
    assert.equal(dbSetup.status, 1);
    assert.match(dbSetup.stderr, /Set DATABASE_URL/);

    const ingest = run('ingest');
    assert.equal(ingest.status, 1);
    assert.match(ingest.stderr, /Set VOYAGE_API_KEY and DATABASE_URL/);
});

test('without .env.local an ingest dry run still works', () => {
    const { status, stdout } = run('ingest', { args: ['--dry-run', '501'], nodeArgs: ['--import', FAKE_FETCH] });
    assert.equal(status, 0);
    assert.match(stdout, /Publication 501: /);
});
