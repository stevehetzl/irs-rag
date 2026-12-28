// Applies db/schema.sql to the database in DATABASE_URL: `npm run db:setup`.
// The connection string holds the password, so nothing here may print it. A `pg` error can carry
// it, or parts of it such as the host and user, so an error object is never printed whole.
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
    fail("Set DATABASE_URL to the database's connection string.");
} else {
    await applySchema(connectionString);
}

async function applySchema(connectionString) {
    const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
    let client;
    try {
        client = new pg.Client({ connectionString });
        await client.connect();
    } catch (error) {
        // Only the code: the message can name the host or the user
        fail(`Could not connect to the database (${error.code ?? 'no error code'}). Check DATABASE_URL.`);
        return;
    }
    try {
        await client.query(schema);
        console.log('The database schema is up to date.');
    } catch (error) {
        // Connected, so this is the database's complaint about the schema
        fail(`Could not apply the schema: ${error.message}`);
    } finally {
        await client.end();
    }
}

function fail(message) {
    console.error(message);
    process.exitCode = 1;
}
