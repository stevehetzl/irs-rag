import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import type { ReactNode } from 'react';
import publications from '@/publications.json';
import { MAX_QUESTION_CHARACTERS } from '../lib/ask.ts';
import { MAX_PASSAGE_LENGTH } from '../lib/chunk.ts';
import { irsUrl } from '../lib/citations.ts';
import { readLibrary, type Library as Read } from '../lib/library.ts';
import { connectLibrary } from '../lib/load-services.ts';
import { DEFAULT_SEARCH_LIMIT } from '../lib/store.ts';
import AskForm from './ask-form.tsx';
import Cover from './cover.tsx';
import Masthead from './masthead.tsx';

/** The page is made again at most once a minute, which is how often the database is read. */
export const revalidate = 60;

export default async function Home() {
    // The build calls no database, so the page it makes has the list in publications.json
    const building = process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD;
    const library = await readLibrary(building ? null : connectLibrary(), publications);
    return (
        <>
            <Masthead />
            <main className="wrap">
                <header className="intro">
                    <h1>Ask a tax question</h1>
                    <p>
                        Answered only from IRS publications, with every <mark>marked</mark> part linked to its source.
                    </p>
                </header>

                <AskForm maxLength={MAX_QUESTION_CHARACTERS} library={<Library publications={library.publications} />} />

                <section className="about" aria-labelledby="how">
                    <h2 id="how">How it works</h2>
                    <ol className="steps">
                        <Step title="Split">
                            Each publication is cut at its headings into passages of up to{' '}
                            {MAX_PASSAGE_LENGTH.toLocaleString('en-US')} characters
                            {library.passages ? `, ${library.passages.toLocaleString('en-US')} in all` : ''}.
                        </Step>
                        <Step title="Index">
                            Voyage’s voyage-4 turns every passage into a vector, stored in Postgres with pgvector.
                        </Step>
                        <Step title="Search">
                            Your question becomes a vector too, and the {DEFAULT_SEARCH_LIMIT} closest passages are
                            picked.
                        </Step>
                        <Step title="Answer">
                            Claude Sonnet 5.6 answers only from those {DEFAULT_SEARCH_LIMIT} and cites them. An answer
                            that cites nothing isn’t shown.
                        </Step>
                    </ol>
                </section>
            </main>

            <footer>
                <div className="wrap">
                    <p>
                        Built by <a href="https://stevehetzel.com">Steve Hetzel</a>. Not affiliated with the IRS, and
                        not tax advice.
                    </p>
                </div>
            </footer>
        </>
    );
}

function Step({ title, children }: { title: string; children: ReactNode }) {
    return (
        <li>
            <h3>{title}</h3>
            <p>{children}</p>
        </li>
    );
}

/** The publications the answers come from. */
function Library({ publications }: { publications: Read['publications'] }) {
    return (
        <section aria-labelledby="library">
            <h2 id="library">Publications</h2>
            {publications.length === 0 && <p className="notice">Nothing is loaded yet.</p>}
            <ul className="library">
                {publications.map(({ number, title, url }) => {
                    const link = irsUrl(url);
                    return (
                        <li key={number}>
                            <Cover number={number} />
                            {link ? <a href={link}>{title}</a> : <span>{title}</span>}
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}
