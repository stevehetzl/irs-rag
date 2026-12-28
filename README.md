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

The name and description on the home page are in `site.json`. CI (`.github/workflows/ci.yml`)
runs lint, the tests and the build on every pull request, with the Node version in `.nvmrc`.
How changes are made here: `AGENTS.md`.
