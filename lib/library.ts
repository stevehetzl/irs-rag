import { datingOf, type Dating } from './chunk.ts';
import type { Queryable } from './store.ts';

// The publications the database holds: for the owner's list, and for the home page.

export type LoadedPublication = Dating & {
    /** For example "501". */
    number: string;
    title: string;
    /** The publication's page on irs.gov. */
    url: string;
    passages: number;
    /** Null for one that was loaded before the time was recorded. */
    loadedAt: Date | null;
};

/** What the home page says has been read. */
export type Library = {
    publications: { number: string; title: string; url: string }[];
    /** How many passages there are in all, or null when that isn't known. */
    passages: number | null;
};

// A passage's address ends with its section, which is cut off
const list = (loadedAt: string) => `SELECT publication, min(title) AS title, max(tax_year) AS tax_year,
        max(revision) AS revision, split_part(min(url), '#', 1) AS url, count(*)::int AS passages, ${loadedAt} AS loaded_at
    FROM passages GROUP BY publication`;

type Row = {
    publication: string;
    title: string;
    /** Null for a publication with a revision date instead. */
    tax_year: number | null;
    revision: string | null;
    url: string;
    passages: number;
    loaded_at: Date | null;
};

/** The loaded publications, in the order of their numbers. */
export async function listLoaded(db: Queryable): Promise<LoadedPublication[]> {
    let rows: unknown[];
    try {
        ({ rows } = await db.query(list('max(loaded_at)')));
    } catch (error) {
        // Postgres's code for a missing column: the schema is older than `loaded_at`
        if ((error as { code?: unknown } | null)?.code !== '42703') throw error;
        ({ rows } = await db.query(list('NULL')));
    }
    return (rows as Row[])
        .map((row) => ({
            number: row.publication,
            title: row.title,
            ...datingOf(row.tax_year === null ? { revision: row.revision as string } : { taxYear: row.tax_year }),
            url: row.url,
            passages: row.passages,
            loadedAt: row.loaded_at
        }))
        .sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true }));
}

/**
 * What `read` finds, or `fallback` when there is nothing to read from or it fails. Only the error's
 * code is logged.
 */
export async function readLibrary(
    read: (() => Promise<LoadedPublication[]>) | null,
    fallback: Library['publications'],
    log: (message: string) => void = console.error
): Promise<Library> {
    if (read) {
        try {
            const publications = await read();
            return { publications, passages: publications.reduce((sum, { passages }) => sum + passages, 0) };
        } catch (error) {
            const code = (error as { code?: unknown } | null)?.code;
            log(`Reading the library failed (${typeof code === 'string' ? code : 'no error code'})`);
        }
    }
    return { publications: fallback, passages: null };
}
