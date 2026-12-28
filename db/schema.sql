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
