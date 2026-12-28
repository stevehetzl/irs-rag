import { createHmac } from 'node:crypto';
import type { Queryable } from './store.ts';

/** How many questions are taken: from one visitor in a clock hour, and by the whole site in a UTC day. */
export const LIMITS = { visitorPerHour: 10, sitePerDay: 50 };

export type LimitReached = 'visitor' | 'site';

/** What a visitor is counted under, so that no IP address is ever stored. */
export function hashVisitor(ip: string, secret: string): string {
    return createHmac('sha256', secret).update(ip).digest('hex');
}

// Rows are kept an hour past their window, so that none is removed while a request that started
// inside the window could still be counting in it
const REMOVE_OLD = `DELETE FROM question_counts WHERE expires_at < now() - interval '1 hour'`;

// One statement, so it all happens at once. A concurrent request waits for the row, then sees the
// new count, and a row at its limit is not updated and returns nothing. A visitor over their limit
// adds nothing to the site's count.
const COUNT = `WITH visitor AS (
    INSERT INTO question_counts AS counts (bucket, expires_at, questions)
    VALUES ($1, date_trunc('hour', now(), 'UTC') + interval '1 hour', 1)
    ON CONFLICT (bucket, expires_at) DO UPDATE SET questions = counts.questions + 1
        WHERE counts.questions < $2
    RETURNING 1
), site AS (
    INSERT INTO question_counts AS counts (bucket, expires_at, questions)
    SELECT 'site', date_trunc('day', now(), 'UTC') + interval '24 hours', 1 FROM visitor
    ON CONFLICT (bucket, expires_at) DO UPDATE SET questions = counts.questions + 1
        WHERE counts.questions < $3
    RETURNING 1
)
SELECT EXISTS (SELECT 1 FROM visitor) AS visitor_ok, EXISTS (SELECT 1 FROM site) AS site_ok`;

/**
 * Counts one question from the visitor, and says which limit refuses it, or null when none does.
 * When the count can't be checked this is an error, and the question must not be answered.
 */
export async function countQuestion(db: Queryable, visitor: string): Promise<LimitReached | null> {
    await db.query(REMOVE_OLD);
    const { rows } = await db.query(COUNT, [visitor, LIMITS.visitorPerHour, LIMITS.sitePerDay]);
    const row = rows[0] as { visitor_ok?: unknown; site_ok?: unknown } | undefined;
    if (typeof row?.visitor_ok !== 'boolean' || typeof row.site_ok !== 'boolean') {
        throw new Error('The question count could not be read');
    }
    if (!row.visitor_ok) return 'visitor';
    return row.site_ok ? null : 'site';
}
