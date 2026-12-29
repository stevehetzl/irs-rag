import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import Image from 'next/image';
import type { ReactNode } from 'react';
import publications from '@/publications.json';
import site from '@/site.json';
import { MAX_QUESTION_CHARACTERS } from '../lib/ask.ts';
import { MAX_PASSAGE_LENGTH } from '../lib/chunk.ts';
import { irsUrl } from '../lib/citations.ts';
import { readLibrary, type Library as Read } from '../lib/library.ts';
import { LIMITS } from '../lib/limits.ts';
import { connectLibrary } from '../lib/load-services.ts';
import { DEFAULT_SEARCH_LIMIT } from '../lib/store.ts';
import AskForm from './ask-form.tsx';
import Cover from './cover.tsx';
import { AnswerIcon, GitHubIcon, IndexIcon, SearchIcon, SplitIcon } from './icons.tsx';
import { Bell } from './notifications.tsx';
import OwnerSignIn from './owner-sign-in.tsx';

const REPO = 'https://github.com/stevehetzl/irs-rag';

/** The page is made again at most once a minute, which is how often the database is read. */
export const revalidate = 60;

export default async function Home() {
    // The build calls no database, so the page it makes has the list in publications.json
    const building = process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD;
    const library = await readLibrary(building ? null : connectLibrary(), publications);
    return (
        <>
            <main>
                <div className="band">
                    <div className="wrap">
                        <div className="masthead">
                            <p className="brand">
                                {/* No alt text: the name is right beside it */}
                                <Image src="/icon.svg" alt="" width={32} height={32} />
                                {site.name}
                            </p>
                            <div className="masthead-end">
                                <a className="code" href={REPO}>
                                    <GitHubIcon />
                                    Code on GitHub
                                </a>
                                <Bell />
                            </div>
                        </div>
                        <h1>Ask the IRS publications a tax question</h1>
                        <p className="lede">
                            The answer comes from the publications’ own text. The parts it can back up are{' '}
                            <mark>marked like this</mark>, each with a link to the passage. If they don’t cover your
                            question, it says so.
                        </p>
                    </div>
                </div>

                <div className="wrap">
                    <AskForm maxLength={MAX_QUESTION_CHARACTERS} library={<Library publications={library.publications} />} />

                    <section className="about" aria-labelledby="how">
                        <h2 id="how">How it works</h2>
                        <ol className="steps">
                            <Step icon={<SplitIcon />} title="Split">
                                Each publication is downloaded from irs.gov and cut at its headings into passages of up
                                to {MAX_PASSAGE_LENGTH.toLocaleString('en-US')} characters
                                {library.passages ? `, ${library.passages.toLocaleString('en-US')} in all` : ''}.
                            </Step>
                            <Step icon={<IndexIcon />} title="Index">
                                Voyage’s voyage-4 model turns every passage into a vector. They’re stored in Postgres
                                and searched with pgvector.
                            </Step>
                            <Step icon={<SearchIcon />} title="Search">
                                Your question becomes a vector too, and the {DEFAULT_SEARCH_LIMIT} passages closest to
                                it are picked.
                            </Step>
                            <Step icon={<AnswerIcon />} title="Answer">
                                Claude Sonnet 5.6 is told to answer only from those {DEFAULT_SEARCH_LIMIT} and to cite
                                them. An answer that cites nothing isn’t shown.
                            </Step>
                        </ol>
                    </section>

                    <section className="about" aria-labelledby="shortfalls">
                        <h2 id="shortfalls">Where it falls short</h2>
                        <ul className="shortfalls">
                            <li>
                                Search goes by meaning, and rows of numbers don’t have much of it. A figure that appears
                                only in a long table can be missed.
                            </li>
                            <li>Each question stands alone. It doesn’t remember the one before.</li>
                            <li>
                                An answer costs about two cents to write, so there’s a limit: {LIMITS.visitorPerHour}{' '}
                                questions an hour for each visitor, and {LIMITS.sitePerDay} a day for everyone together.
                            </li>
                        </ul>
                    </section>
                </div>
            </main>

            <footer>
                <div className="wrap">
                    <p>
                        Built by <a href="https://stevehetzel.com">Steve Hetzel</a>. Not affiliated with the IRS, and
                        not tax advice.
                    </p>
                    <OwnerSignIn />
                </div>
            </footer>
        </>
    );
}

function Step({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
    return (
        <li>
            {icon}
            <h3>{title}</h3>
            <p>{children}</p>
        </li>
    );
}

/** The publications the answers come from. */
function Library({ publications }: { publications: Read['publications'] }) {
    return (
        <section aria-labelledby="library">
            <h2 id="library">What it has read</h2>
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
