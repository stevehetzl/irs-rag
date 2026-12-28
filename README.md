# irs-rag

Answers questions about IRS publications, with citations to the source.

A [Next.js](https://nextjs.org) app (App Router, TypeScript).

```sh
npm install
npm run dev      # http://localhost:3000
npm run lint
npm test         # node:test, in test/
npm run build
```

## Database

Passages and their embeddings are stored in Postgres with
[pgvector](https://github.com/pgvector/pgvector). Set `DATABASE_URL` to its connection string, then
apply the schema (`db/schema.sql`), which is safe to run more than once:

```sh
npm run db:setup
```

The connection string holds a password: keep it out of the repo. The tests and the build don't
need a database.

## Loading the publications

`publications.json` lists the IRS publications to answer from. This command, run by hand, downloads
each one from irs.gov, splits it into passages, embeds them with
[Voyage](https://www.voyageai.com) and replaces what the database held for that publication:

```sh
npm run ingest                # all of them
npm run ingest -- 501 502     # only these
npm run ingest -- --dry-run   # download, parse and split, but embed and store nothing
```

It needs these environment variables, except for a dry run:

| Variable | What it is |
| --- | --- |
| `VOYAGE_API_KEY` | A Voyage API key, for the embeddings |
| `DATABASE_URL` | The database's connection string, with the schema applied (above) |

It prints each publication's title, tax year, and section and passage counts. One that fails keeps
its old passages and doesn't stop the others, and the command then exits with an error.

The name and description on the home page are in `site.json`. CI (`.github/workflows/ci.yml`)
runs lint, the tests and the build on every pull request, with the Node version in `.nvmrc`.
How changes are made here: `AGENTS.md`.
