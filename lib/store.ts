import { datingOf, type Passage } from './chunk.ts';

/** How many passages a search returns unless told otherwise. */
export const DEFAULT_SEARCH_LIMIT = 8;

/** What these functions need of a `pg` client or pool, so that tests can pass a fake. */
export interface Queryable {
    query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

/** A `pg` pool. `totalCount` is what tells it apart from a client, which also has `connect`. */
export interface ConnectionPool extends Queryable {
    totalCount: number;
    connect(): Promise<Queryable & { release(destroy?: boolean): void }>;
}

export type Match = {
    passage: Passage;
    /** Cosine similarity to the query: 1 for the same direction, lower when less alike. */
    similarity: number;
};

type Row = {
    id: string;
    publication: string;
    title: string;
    /** Null for a publication with a revision date instead. */
    tax_year: number | null;
    revision: string | null;
    headings: string[];
    url: string;
    position: number;
    text: string;
    similarity: number;
};

/**
 * Replaces everything stored for the passages' publication, of every tax year, with these passages.
 * `embeddings` are in the same order as `passages`. It all happens or, on an error, none of it.
 */
export async function replacePublication(
    db: Queryable | ConnectionPool,
    passages: Passage[],
    embeddings: number[][],
    model: string
): Promise<void> {
    // An empty list is more likely a failed parse than a wish to delete the publication
    if (!passages.length) throw new Error('There are no passages to store');
    const { publication } = passages[0];
    if (passages.some((passage) => passage.publication !== publication)) {
        throw new Error('The passages are from more than one publication');
    }
    if (embeddings.length !== passages.length) {
        throw new Error(`There are ${passages.length} passages but ${embeddings.length} embeddings`);
    }

    // A pool may run each query on a different connection, so a transaction needs one of its own
    const connection = 'totalCount' in db ? await db.connect() : null;
    const client = connection ?? db;
    let broken = false;
    try {
        await client.query('BEGIN');
        await client.query('DELETE FROM passages WHERE publication = $1', [publication]);
        for (const [index, passage] of passages.entries()) {
            await client.query(
                `INSERT INTO passages
                    (id, publication, title, tax_year, revision, headings, url, position, text,
                    embedding_model, embedding)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::vector)`,
                [
                    passage.id,
                    passage.publication,
                    passage.title,
                    passage.taxYear ?? null,
                    passage.revision ?? null,
                    passage.headings,
                    passage.url,
                    passage.position,
                    passage.text,
                    model,
                    toVector(embeddings[index])
                ]
            );
        }
        await client.query('COMMIT');
    } catch (error) {
        try {
            await client.query('ROLLBACK');
        } catch {
            // The first error says more. The connection is in an unknown state, so drop it.
            broken = true;
        }
        throw error;
    } finally {
        connection?.release(broken);
    }
}

/** The passages nearest the vector by cosine distance, nearest first, among those of the model. */
export async function searchPassages(
    db: Queryable,
    embedding: number[],
    model: string,
    limit: number = DEFAULT_SEARCH_LIMIT
): Promise<Match[]> {
    const { rows } = await db.query(
        `SELECT id, publication, title, tax_year, revision, headings, url, position, text,
            1 - (embedding <=> $1::vector) AS similarity
        FROM passages
        WHERE embedding_model = $2
        ORDER BY embedding <=> $1::vector
        LIMIT $3`,
        [toVector(embedding), model, limit]
    );
    return (rows as Row[]).map((row) => ({
        passage: {
            id: row.id,
            publication: row.publication,
            title: row.title,
            ...datingOf(row.tax_year === null ? { revision: row.revision as string } : { taxYear: row.tax_year }),
            headings: row.headings,
            url: row.url,
            position: row.position,
            text: row.text
        },
        similarity: row.similarity
    }));
}

/** A vector as pgvector reads it. */
function toVector(embedding: number[]): string {
    return JSON.stringify(embedding);
}
