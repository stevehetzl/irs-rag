-- The database's schema. `npm run db:setup` applies it, and it is safe to run more than once.

CREATE EXTENSION IF NOT EXISTS vector;

-- One row for each passage (`Passage` in lib/chunk.ts), with its embedding
CREATE TABLE IF NOT EXISTS passages (
    id text PRIMARY KEY,
    publication text NOT NULL,
    title text NOT NULL,
    tax_year integer NOT NULL,
    headings text[] NOT NULL,
    url text NOT NULL,
    position integer NOT NULL,
    text text NOT NULL,
    -- Vectors from different models can't be compared, so a search names the one it wants
    embedding_model text NOT NULL,
    embedding vector(1024) NOT NULL
);

-- No vector index on purpose: exact search is fast enough for a few thousand passages, and it
-- finds the true nearest ones.

-- How many questions were taken in each window that the limits in lib/limits.ts count. A bucket is
-- 'site', or an HMAC of a visitor's IP address, never the address itself. Questions aren't stored.
CREATE TABLE IF NOT EXISTS question_counts (
    bucket text NOT NULL,
    -- When the window ends, which also says which window it is
    expires_at timestamptz NOT NULL,
    questions integer NOT NULL,
    PRIMARY KEY (bucket, expires_at)
);
