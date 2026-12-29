// Loads the publications in publications.json into the database: `npm run ingest`.
// The key and the connection string are secrets, so nothing here may print them, or print an error
// object that could hold them.
import pg from 'pg';
import { ingest, readArguments } from '../lib/ingest.ts';
import { replacePublication } from '../lib/store.ts';
import { createVoyageEmbedder } from '../lib/voyage.ts';
import publications from '../publications.json' with { type: 'json' };

try {
    await run(process.argv.slice(2));
} catch (error) {
    fail(error.message);
}

async function run(args) {
    const { dryRun, chosen } = readArguments(args, publications);
    if (dryRun) {
        console.log('Dry run: nothing is embedded or stored.');
        await loadAll(chosen);
        return;
    }

    const { VOYAGE_API_KEY: apiKey, DATABASE_URL: connectionString } = process.env;
    const missing = [!apiKey && 'VOYAGE_API_KEY', !connectionString && 'DATABASE_URL'].filter(Boolean);
    if (missing.length) {
        fail(`Set ${missing.join(' and ')}, or use --dry-run, which needs neither.`);
        return;
    }

    // A pool, so that a connection dropped while a publication was being embedded is replaced
    const pool = new pg.Pool({ connectionString, max: 1 });
    // Unhandled, an idle connection's error would end the command and print the whole error
    pool.on('error', () => {});
    // A checked-out client needs its own: the pool's covers only idle ones
    pool.on('connect', (client) => client.on('error', () => {}));
    try {
        await loadAll(chosen, {
            embedder: createVoyageEmbedder(apiKey, fetch),
            store: {
                replacePublication: (passages, embeddings, model) =>
                    replacePublication(pool, passages, embeddings, model)
            }
        });
    } finally {
        await pool.end();
    }
}

async function loadAll(chosen, load) {
    const outcomes = await ingest({ publications: chosen, fetch, load, report });
    const failed = outcomes.filter((outcome) => !outcome.ok).length;
    if (failed) fail(`${failed} of ${outcomes.length} publications failed.`);
}

function report(outcome) {
    const name = `Publication ${outcome.number}`;
    if (outcome.ok) {
        const { title, taxYear, revision, sections, passages, lookupNotes = [] } = outcome;
        const date = revision ? `revised ${revision}` : `tax year ${taxYear}`;
        console.log(`${name}: ${title} (${date}), ${sections} sections, ${passages} passages`);
        for (const note of lookupNotes) console.log(`  Lookup table: ${note}`);
    } else {
        console.error(`${name} failed: ${outcome.error}`);
    }
}

function fail(message) {
    console.error(message);
    process.exitCode = 1;
}
