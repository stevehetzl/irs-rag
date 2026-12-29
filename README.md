# irs-rag

Answers questions about IRS publications, with citations to the source. Ask a tax question, and each
cited part of the answer links to the passage it came from. Not affiliated with the IRS, and not tax
advice.

**Try it: [irs-rag.vercel.app](https://irs-rag.vercel.app)**

![The question "What is the standard deduction if I’m single and under 65?" and its answer, $15,750 for tax year 2025, with the cited words underlined and numbered. Beside it, the five sources, from Publications 501 and 17, each with a link to irs.gov.](docs/images/answer.webp)

## How it works

1. Each publication is cut at its headings into passages.
2. Voyage's `voyage-4` turns each passage into a vector, stored in Postgres with pgvector.
3. A question becomes a vector too, and the 8 closest passages are picked.
4. Claude Sonnet 5.6 answers only from those passages and cites them. An answer that cites nothing
   isn't shown.

## What it doesn't do well

- **It knows only what is loaded.** `publications.json` starts it with five publications (17, 501,
  502, 503 and 596). It hasn't read the forms, their instructions or the tax law itself.
- **No follow-ups.** Each question is answered on its own. When an answer asks for a missing fact, as
  the one above does, ask the whole question again with the fact in it.
- **Search can miss.** If the passage that matters isn't among the 8 picked, the answer leaves it out
  or says it doesn't know. Big lookup tables, whose passages all look alike, are the hard case.
- **A citation isn't a proof.** Only the underlined words are tied to a passage. The rest of an
  answer, its opening sentences included, is the model's own wording, so check what matters.
- **Tables turn into plain text**, and a worksheet is hard to follow that way.
- **It can be out of date.** A publication changes here only when someone loads it again, and not all
  are for the same tax year, so look at the date on each source.

## Running it

A [Next.js](https://nextjs.org) app (App Router, TypeScript).

```sh
npm install
npm run dev      # http://localhost:3000
npm run lint
npm test         # node:test, in test/
npm run build
```

## Keys

For local use, put the variables that the sections below name in `.env.local`, one `NAME=value` per
line. Next.js reads it for the app, and `npm run db:setup` and `npm run ingest` load it too, when
it exists. A variable already set in your shell wins over the file. Git ignores it: never commit
it.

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

It prints each publication's title, tax year or revision date, and section and passage counts. One
that fails keeps its old passages and doesn't stop the others, and the command then exits with an
error.

Most publications are headed with a tax year, as in `(2025)`. Some are headed with a revision date
instead, as in `(12/2025)`. That is kept and shown as a revision date, never as a tax year, since the
publication may be for returns of later years.

A lookup table, such as the EIC Table, has a row for each range of amounts, too many for a search to
pick the right ones reliably, and no row says what the largest amount is. So loading adds a note to
each passage of such a table (`lib/lookup-table.ts`): the range its rows cover, its columns and the
largest amount in each. The command prints these notes, to be checked against irs.gov.

A table split over passages repeats its title and header rows in each, as long as they leave room for
the rows. So that they do, a header cell that spans columns is written once, with the columns it covers,
as in "Married filing jointly and you have– (columns 7–10)". A split table also keeps its footnotes
with the rows that refer to them: a passage whose
rows are marked `[2]` also ends with footnote 2 (`lib/footnotes.ts`), up to 1,000 characters of
footnotes.

## Loading from the app

The signed-in owner (below) can also load and remove publications, on the **Documents** page
(`/documents`, linked beside their name at the top of the page). It lists what is loaded, adds
publications, and shows each load's stages and passages as it goes. Anyone else gets a 404.
What can be loaded is the list in `catalog.json`, by number: no address is ever taken from a
request. `publications.json` stays the starting set for the command above.

![The Documents page during a load: Publication 505 at the Embed stage with 0 of 244 passages, the loaded publications with their tax year and passage counts, and the list of those that can be added.](docs/images/loading.webp)

The home page lists the publications that the database holds and counts their passages, reading it
at most once a minute. When it can't be read, it lists those of `publications.json` instead. So does
the page that the build makes, as the build calls no database, until it is first made again.

When the loaded publications aren't those of `publications.json`, the Documents page has a button to
reset them: it removes the others and loads the missing ones. Those that are already loaded stay as
they are.

When a publication was loaded is in the column `loaded_at`. On a database set up before it, run
`npm run db:setup` again: until then, and for what was loaded before, the time isn't shown.

The page uses these routes:

| Route | What it does |
| --- | --- |
| `GET /api/publications` | The loaded publications, as `{"publications": [...]}` |
| `POST /api/jobs` with `{"publication": "501"}` | Makes a job to load it and answers at once, with `{"job": {...}}` |
| `GET /api/jobs` | The latest 100 jobs, newest first, as `{"jobs": [...]}` |
| `DELETE /api/publications/501` | Removes its passages, unless a job of it is unfinished (409) |
| `POST /api/jobs/seen` with `{"ids": [1, 2]}` | Records that the owner saw that these jobs finished |
| `POST /api/jobs/run` | Goes on with the waiting jobs. Only the app calls it (below) |

A request that isn't the owner's gets 401, and a `POST` or `DELETE` must also carry this site's
`Origin`, or gets 403.

A job is `waiting`, `downloading`, `splitting`, `embedding`, `storing`, `done` or `failed`, with
`done` and `total` counting its passages, and a plain `error` when it failed. The old passages stay
until all the new ones replace them in one transaction. One job runs at a time and the others wait
in order, which the database's indexes make sure of. A running job with no update for 2 minutes
counts as failed, as interrupted, and can be started again.

The work goes on after the reply (`after()`, with `maxDuration` 300 in `app/api/jobs/route.ts`).
One run starts no further job after its first minute. When that leaves jobs waiting, it asks for
another run with a `POST` of `/api/jobs/run` on the same address, so they are loaded with no page
open. That request carries a token signed with `SESSION_SECRET` that is good for a minute, and the
server has to be able to reach the address that its own requests come to. If the request fails, or a
run is cut off before it can make it, a job left waiting is started by the next `GET` or `POST` of
`/api/jobs`.

The owner also has a bell in the header of every page, with the number of finished loads not seen
yet. It opens a drawer of the loads, and opening it marks them as seen in the database, for every
device. A load that finishes while the app is open also shows a short message in a corner. The app
reads the jobs every 2 seconds while one is unfinished, every 10 while only the drawer is open, else
once a minute, and never while the tab is hidden (`lib/notice-view.ts`).

![The notification drawer, open at the right of the home page: one load under way, one waiting, and three finished, each with its passage count and how long it took.](docs/images/notifications.webp)

These routes need `DATABASE_URL` with the schema applied, `VOYAGE_API_KEY`, and the sign-in set up.
Until `npm run db:setup` has made the `load_jobs` table, they answer that it has to be run, and the
rest of the site works as before.

## Asking a question

The home page takes a question and shows the answer, with numbered citations and their sources. It
calls `POST /api/ask`, which answers one question from the stored passages:

```sh
curl http://localhost:3000/api/ask --json '{"question": "Who has to file a return?"}'
```

The reply is `{"kind": "answer", "parts": [...], "sources": [...]}`, or `{"kind": "no-answer"}` when
the passages don't answer it. A refused or failed question gets `{"error": "..."}`, with status 400
(not 3 to 500 characters), 413 (body too large), 429 (a limit was reached) or 503 (something failed).

Each question costs money, so there are limits, set in `lib/limits.ts`: 10 an hour for each visitor
and 50 a day (UTC) for the whole site. They are counted in the database, where a visitor is only an
HMAC of the IP address. Questions aren't stored or logged. The owner, signed in (below), is not held
to these limits, and their questions aren't counted.

The route needs these environment variables, and the schema applied (`npm run db:setup`). The build
needs none of them.

| Variable | What it is |
| --- | --- |
| `ANTHROPIC_API_KEY` | An Anthropic API key, for writing the answers |
| `VOYAGE_API_KEY` | A Voyage API key, for embedding the question |
| `DATABASE_URL` | The database's connection string |
| `RATE_LIMIT_SECRET` | A long random string, the key for the HMAC of visitors' IP addresses |

## Owner sign-in

The site's owner can sign in with GitHub, from the link at the top right, and ask without the limits
above. There are no accounts for visitors: every other GitHub account is refused. The Anthropic
workspace's monthly cap still holds for everyone.

Sign-in asks GitHub for no scope, only the public profile, and doesn't keep GitHub's token. The
session is a signed cookie that lasts 7 days.

To set it up, make an OAuth app on GitHub: Settings › Developer settings › OAuth Apps › New OAuth
App. Give it the site's address as the homepage URL, and that address followed by `/auth/callback`
as the authorization callback URL (locally, `http://localhost:3000/auth/callback`; an OAuth app has
one callback URL, so local use needs an app of its own). Then generate a client secret, and set:

| Variable | What it is |
| --- | --- |
| `GITHUB_CLIENT_ID` | The OAuth app's client ID |
| `GITHUB_CLIENT_SECRET` | The OAuth app's client secret |
| `SESSION_SECRET` | A random string of at least 32 characters, the key that signs sessions (`openssl rand -hex 32` makes one) |
| `OWNER_GITHUB_ID` | The numeric id of the owner's account, not the login, which can change hands: the `id` at `https://api.github.com/users/<login>` |

With any of them missing, or a shorter `SESSION_SECRET`, there is no sign-in: the link is hidden,
`/auth/github`, `/auth/callback`, `/auth/signout` and `/api/me` answer 404, and the rest of the site
works the same. Changing `SESSION_SECRET` signs the owner out everywhere.

The site's name and the description that search engines show are in `site.json`. CI (`.github/workflows/ci.yml`)
runs lint, the tests and the build on every pull request, with the Node version in `.nvmrc`.
How changes are made here: `AGENTS.md`.
