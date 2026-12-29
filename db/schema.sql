-- The database's schema. `npm run db:setup` applies it, and it is safe to run more than once.

CREATE EXTENSION IF NOT EXISTS vector;

-- One row for each passage (`Passage` in lib/chunk.ts), with its embedding
CREATE TABLE IF NOT EXISTS passages (
    id text PRIMARY KEY,
    publication text NOT NULL,
    title text NOT NULL,
    -- Null for a publication with a revision date instead
    tax_year integer,
    headings text[] NOT NULL,
    url text NOT NULL,
    position integer NOT NULL,
    text text NOT NULL,
    -- Vectors from different models can't be compared, so a search names the one it wants
    embedding_model text NOT NULL,
    embedding vector(1024) NOT NULL
);

-- When the passage was stored, which is when its publication was loaded. Null for passages that were
-- stored before this column.
ALTER TABLE passages ADD COLUMN IF NOT EXISTS loaded_at timestamptz;
-- Set apart, so that the passages from before don't get the time of this change
ALTER TABLE passages ALTER COLUMN loaded_at SET DEFAULT now();

-- A publication is dated by its tax year or else by its revision date, such as '12/2025'
ALTER TABLE passages ADD COLUMN IF NOT EXISTS revision text;
ALTER TABLE passages ALTER COLUMN tax_year DROP NOT NULL;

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

-- One row for each load of a publication that the owner asked for (lib/job-store.ts)
CREATE TABLE IF NOT EXISTS load_jobs (
    -- Also the order in which the waiting jobs run
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    publication text NOT NULL,
    status text NOT NULL DEFAULT 'waiting'
        CHECK (status IN ('waiting', 'downloading', 'splitting', 'embedding', 'storing', 'done', 'failed')),
    passages_done integer NOT NULL DEFAULT 0,
    passages_total integer NOT NULL DEFAULT 0,
    -- Why it failed, as the owner is shown it: never a key or a connection string
    error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    -- Whether the owner has seen that it finished
    seen boolean NOT NULL DEFAULT false
);

-- One job runs at a time: a second row can't take a running status while one has it
CREATE UNIQUE INDEX IF NOT EXISTS load_jobs_one_running ON load_jobs ((true))
    WHERE status IN ('downloading', 'splitting', 'embedding', 'storing');

-- A publication has at most one job that hasn't finished
CREATE UNIQUE INDEX IF NOT EXISTS load_jobs_one_unfinished ON load_jobs (publication)
    WHERE status NOT IN ('done', 'failed');
