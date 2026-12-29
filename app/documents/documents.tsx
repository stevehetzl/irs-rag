'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { dateLabel, irsUrl } from '../../lib/citations.ts';
import {
    readJobs,
    readPublications,
    removeLoaded,
    SIGNED_OUT_MESSAGE,
    startLoad,
    type LoadedView
} from '../../lib/documents-client.ts';
import { createPoller, type Poller } from '../../lib/job-poller.ts';
import {
    announcement,
    barOf,
    filterCatalog,
    isActive,
    shownJobs,
    stagesOf,
    timeTaken,
    type JobView
} from '../../lib/load-view.ts';
import Cover from '../cover.tsx';

type Entry = { number: string; title: string; url: string };

const STAGE_STATES = { done: 'done', current: 'in progress', todo: 'not started' };

/** The loads under way, the loaded publications and the publications that can be added. */
export default function Documents({ catalog }: { catalog: Entry[] }) {
    const [jobs, setJobs] = useState<JobView[]>([]);
    const [now, setNow] = useState(0);
    /** Null until it was first read. */
    const [loaded, setLoaded] = useState<LoadedView[] | null>(null);
    const [readProblem, setReadProblem] = useState('');
    const [problem, setProblem] = useState('');
    const [said, setSaid] = useState('');
    const [query, setQuery] = useState('');
    const [chosen, setChosen] = useState<string[]>([]);
    /** The number of the publication whose removal is being asked about. */
    const [confirming, setConfirming] = useState<string | null>(null);
    const [sending, setSending] = useState(false);

    const poller = useRef<Poller>(null);
    const seenJobs = useRef<JobView[] | null>(null);
    /** The finished jobs when the publications were last read: another one means reading them again. */
    const finishedJobs = useRef('');
    const stale = useRef(true);
    // A ref, as a second click can come before `sending` is rendered
    const busy = useRef(false);
    const loadingHeading = useRef<HTMLHeadingElement>(null);
    const loadedHeading = useRef<HTMLHeadingElement>(null);
    const keepButton = useRef<HTMLButtonElement>(null);

    const read = useCallback(async () => {
        const reply = await readJobs();
        if (!reply.ok) {
            setReadProblem(reply.message);
            return !reply.signedOut && !!seenJobs.current?.some(isActive);
        }
        const list = reply.value.jobs;
        const finished = list
            .filter((job) => !isActive(job))
            .map(({ id }) => id)
            .join();
        if (stale.current || finished !== finishedJobs.current) {
            // Cleared first, so that a removal while this is read asks for another reading
            stale.current = false;
            const publications = await readPublications();
            if (!publications.ok) {
                stale.current = true;
                setReadProblem(publications.message);
                // Those on screen too, or a failure as the last load finishes would leave it shown as running
                return !publications.signedOut && [...list, ...(seenJobs.current ?? [])].some(isActive);
            }
            finishedJobs.current = finished;
            setLoaded(publications.value);
        }
        const news = announcement(seenJobs.current, list);
        if (news) setSaid(news);
        seenJobs.current = list;
        setJobs(list);
        setNow(reply.value.now);
        setReadProblem('');
        return list.some(isActive);
    }, []);

    useEffect(() => {
        const made = createPoller({ read, hidden: () => document.hidden });
        const changed = () => made.visibilityChanged();
        document.addEventListener('visibilitychange', changed);
        poller.current = made;
        made.poke();
        return () => {
            document.removeEventListener('visibilitychange', changed);
            made.stop();
        };
    }, [read]);

    useEffect(() => {
        if (confirming) keepButton.current?.focus();
    }, [confirming]);

    const shown = shownJobs(jobs, loaded ?? []);
    const loading = new Set(shown.filter(isActive).map(({ publication }) => publication));
    const addable = catalog.filter(
        ({ number }) => !loading.has(number) && !loaded?.some((publication) => publication.number === number)
    );
    const matches = filterCatalog(addable, query);
    // Also those that the filter hides
    const picked = chosen.filter((number) => addable.some((entry) => entry.number === number));
    const titleOf = (number: string) =>
        catalog.find((entry) => entry.number === number)?.title ?? `Publication ${number}`;
    const signedOut = [problem, readProblem].includes(SIGNED_OUT_MESSAGE);
    const shownProblem = signedOut ? SIGNED_OUT_MESSAGE : problem || readProblem;

    async function send(action: () => Promise<void>) {
        if (busy.current) return;
        busy.current = true;
        setSending(true);
        setProblem('');
        await action();
        busy.current = false;
        setSending(false);
        poller.current?.poke();
    }

    /** One after the other, so that they are loaded in this order. */
    function load(numbers: string[]) {
        return send(async () => {
            for (const number of numbers) {
                const reply = await startLoad(number);
                if (!reply.ok) {
                    setProblem(reply.message);
                    return;
                }
                setChosen((before) => before.filter((other) => other !== number));
            }
        });
    }

    function remove(number: string) {
        return send(async () => {
            const reply = await removeLoaded(number);
            if (!reply.ok) {
                setProblem(reply.message);
                keep(number);
                return;
            }
            setConfirming(null);
            stale.current = true;
            setSaid(`Publication ${number} was removed.`);
            // The button that had the focus goes away with its publication
            loadedHeading.current?.focus();
        });
    }

    function keep(number: string) {
        setConfirming(null);
        // The button is back once this is rendered
        requestAnimationFrame(() => document.getElementById(`remove-${number}`)?.focus());
    }

    function choose(number: string, checked: boolean) {
        setChosen((before) => (checked ? [...before, number] : before.filter((other) => other !== number)));
    }

    return (
        <div className="ask-layout">
            <div className="ask-column">
                {/* Always on the page: a screen reader may miss a region that arrives with its text */}
                <p role="status" className="visually-hidden">
                    {said}
                </p>
                <p role="alert" className="message problem">
                    {shownProblem}
                    {/* Here, as the footer doesn't notice a session that ended while the page was open */}
                    {signedOut && (
                        <>
                            {' '}
                            <a href="/auth/github">Sign in again</a>
                        </>
                    )}
                </p>
                {readProblem && (
                    <button type="button" className="secondary" onClick={() => poller.current?.poke()}>
                        Read again
                    </button>
                )}

                {shown.length > 0 && (
                    <section className="panel" aria-labelledby="loading-heading">
                        <h2 id="loading-heading" ref={loadingHeading} tabIndex={-1}>
                            Loading
                        </h2>
                        <ul className="publications">
                            {shown.map((job) => (
                                <li key={job.id}>
                                    <Cover number={job.publication} />
                                    <div>
                                        <h3>{titleOf(job.publication)}</h3>
                                        {job.status === 'failed' ? (
                                            <>
                                                <p className="failure">{job.error}</p>
                                                {loaded?.some(({ number }) => number === job.publication) && (
                                                    <p className="notice">What was loaded before is still there.</p>
                                                )}
                                                <div className="actions">
                                                    <button
                                                        type="button"
                                                        className="secondary"
                                                        aria-disabled={sending}
                                                        onClick={() => {
                                                            // The button goes away once the load starts
                                                            loadingHeading.current?.focus();
                                                            load([job.publication]);
                                                        }}
                                                    >
                                                        Try again
                                                        <span className="visually-hidden">
                                                            : Publication {job.publication}
                                                        </span>
                                                    </button>
                                                </div>
                                            </>
                                        ) : (
                                            <Progress job={job} now={now} />
                                        )}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}

                <section className="panel" aria-labelledby="loaded-heading">
                    <h2 id="loaded-heading" ref={loadedHeading} tabIndex={-1}>
                        Loaded
                    </h2>
                    {!loaded && !readProblem && <p className="notice">Reading the list…</p>}
                    {loaded?.length === 0 && <p className="notice">Nothing is loaded yet.</p>}
                    <ul className="publications">
                        {loaded?.map(({ number, title, taxYear, revision, url, passages, loadedAt }) => {
                            const link = irsUrl(url);
                            const inUse = loading.has(number);
                            return (
                                <li key={number}>
                                    <Cover number={number} />
                                    <div>
                                        <h3>{link ? <a href={link}>{title}</a> : title}</h3>
                                        <p className="notice">
                                            {dateLabel({ taxYear, revision })} · {passages.toLocaleString('en-US')} passages ·{' '}
                                            {loadedAt ? `Loaded ${formatTime(loadedAt)}` : 'Load time not recorded'}
                                        </p>
                                        {confirming === number ? (
                                            <div
                                                className="actions"
                                                role="group"
                                                aria-labelledby={`confirm-${number}`}
                                                onKeyDown={(event) => event.key === 'Escape' && keep(number)}
                                            >
                                                <p id={`confirm-${number}`}>
                                                    Remove Publication {number} and its passages?
                                                </p>
                                                <button
                                                    type="button"
                                                    className="secondary danger"
                                                    aria-disabled={sending}
                                                    onClick={() => remove(number)}
                                                >
                                                    Yes, remove
                                                </button>
                                                <button
                                                    type="button"
                                                    className="secondary"
                                                    ref={keepButton}
                                                    onClick={() => keep(number)}
                                                >
                                                    Keep it
                                                </button>
                                            </div>
                                        ) : (
                                            <div className="actions">
                                                {/* Not `disabled`, which would take the keyboard focus away */}
                                                <button
                                                    type="button"
                                                    className="secondary"
                                                    aria-disabled={sending || inUse}
                                                    onClick={() => !inUse && load([number])}
                                                >
                                                    Load again
                                                    <span className="visually-hidden">: Publication {number}</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    className="secondary"
                                                    id={`remove-${number}`}
                                                    aria-disabled={sending || inUse}
                                                    onClick={() => !inUse && setConfirming(number)}
                                                >
                                                    Remove
                                                    <span className="visually-hidden">: Publication {number}</span>
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                </section>
            </div>

            <aside className="panel">
                <section aria-labelledby="add-heading">
                    <h2 id="add-heading">Add a publication</h2>
                    <form
                        onSubmit={(event) => {
                            event.preventDefault();
                            if (picked.length) load(picked);
                        }}
                    >
                        <label className="filter-label" htmlFor="filter">
                            Filter by number or title
                        </label>
                        <input
                            id="filter"
                            type="search"
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            // Enter in the filter must not start the loads
                            onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
                        />
                        <ul className="choices">
                            {matches.map(({ number, title }) => (
                                <li key={number}>
                                    <label>
                                        <input
                                            type="checkbox"
                                            checked={picked.includes(number)}
                                            onChange={(event) => choose(number, event.target.checked)}
                                        />
                                        <span>
                                            <strong>{number}</strong> {title}
                                        </span>
                                    </label>
                                </li>
                            ))}
                        </ul>
                        {matches.length === 0 && (
                            <p className="notice">
                                {addable.length ? 'No publication matches.' : 'Every publication is loaded or loading.'}
                            </p>
                        )}
                        <button type="submit" className="ask" aria-disabled={sending || !picked.length}>
                            {picked.length > 1 ? `Load ${picked.length} publications` : 'Load publication'}
                        </button>
                    </form>
                </section>
            </aside>
        </div>
    );
}

/** The stages of an unfinished load, the embedding's bar and the time it has taken. */
function Progress({ job, now }: { job: JobView; now: number }) {
    const bar = barOf(job);
    return (
        <>
            <ol className="stages" aria-label={`Stages of Publication ${job.publication}`}>
                {stagesOf(job.status).map(({ name, state }) => (
                    <li key={name} className={state} aria-current={state === 'current' ? 'step' : undefined}>
                        {name}
                        <span className="visually-hidden">, {STAGE_STATES[state]}</span>
                    </li>
                ))}
            </ol>
            {bar && (
                <>
                    <progress
                        max={bar.total}
                        value={bar.done}
                        aria-label={`Embedding Publication ${job.publication}`}
                        aria-valuetext={bar.label}
                    />
                    <p className="count">{bar.label}</p>
                </>
            )}
            <p className="notice">
                {job.status === 'waiting' && 'Waiting for its turn · '}
                {timeTaken(job, now)} since you asked
            </p>
        </>
    );
}

function formatTime(time: string): string {
    return new Date(time).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
}
