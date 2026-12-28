import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../scripts/db-setup.mjs', import.meta.url));

const run = (env) => spawnSync(process.execPath, [SCRIPT], { env: { ...process.env, ...env }, encoding: 'utf8' });

test('db:setup without DATABASE_URL says to set it', () => {
    const { status, stderr } = run({ DATABASE_URL: '' });
    assert.equal(status, 1);
    assert.match(stderr, /Set DATABASE_URL/);
});

test('db:setup never prints the connection string', () => {
    // Malformed, so it fails before anything goes on the network. Node's error for it holds the string.
    const { status, stdout, stderr } = run({ DATABASE_URL: 'postgres://made-up-user:made-up-pass@[made-up-host' });
    assert.equal(status, 1);
    assert.match(stderr, /Could not connect to the database \(ERR_INVALID_URL\)/);
    assert.doesNotMatch(stdout + stderr, /made-up/);
});
