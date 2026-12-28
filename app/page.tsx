import Image from 'next/image';
import type { ReactNode } from 'react';
import publications from '@/publications.json';
import site from '@/site.json';
import { MAX_QUESTION_CHARACTERS } from '../lib/ask.ts';
import { MAX_PASSAGE_LENGTH } from '../lib/chunk.ts';
import { LIMITS } from '../lib/limits.ts';
import { DEFAULT_SEARCH_LIMIT } from '../lib/store.ts';
import AskForm from './ask-form.tsx';
import { AnswerIcon, GitHubIcon, IndexIcon, SearchIcon, SplitIcon } from './icons.tsx';
import OwnerSignIn from './owner-sign-in.tsx';

const REPO = 'https://github.com/stevehetzl/irs-rag';

export default function Home() {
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
                            <a className="code" href={REPO}>
                                <GitHubIcon />
                                Code on GitHub
                            </a>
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
                    <AskForm maxLength={MAX_QUESTION_CHARACTERS} library={<Library />} />

                    <section className="about" aria-labelledby="how">
                        <h2 id="how">How it works</h2>
                        <ol className="steps">
                            <Step icon={<SplitIcon />} title="Split">
                                Each publication is downloaded from irs.gov and cut at its headings into passages of up
                                to {MAX_PASSAGE_LENGTH.toLocaleString('en-US')} characters, about 1,500 in all.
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

/**
 * The publications the answers come from: the starting set. The owner can only load others once sign-in
 * is set up, and #42 then reads this list, and the number of passages above, from the database.
 */
function Library() {
    return (
        <section aria-labelledby="library">
            <h2 id="library">What it has read</h2>
            <ul className="library">
                {publications.map(({ number, title, url }) => (
                    <li key={number}>
                        <span className="cover">
                            <span className="visually-hidden">Publication </span>
                            {number}
                        </span>
                        <a href={url}>{title}</a>
                    </li>
                ))}
            </ul>
        </section>
    );
}
