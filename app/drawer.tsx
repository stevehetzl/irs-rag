'use client';

import { useEffect, useRef, useState } from 'react';
import { startLoad } from '../lib/documents-client.ts';
import { isActive, type JobView } from '../lib/load-view.ts';
import { agoLabel, canRetry, drawerJobs, outcomeOf } from '../lib/notice-view.ts';
import Cover from './cover.tsx';
import { CloseIcon } from './icons.tsx';
import Progress from './progress.tsx';

/** The loads, in a dialog at the right. Esc and a click outside close it. */
export default function Drawer({
    open,
    jobs,
    now,
    catalog,
    problem,
    signedOut,
    onClose,
    onRetried
}: {
    open: boolean;
    jobs: JobView[] | null;
    now: number;
    catalog: { number: string; title: string }[];
    problem: string;
    signedOut: boolean;
    onClose: () => void;
    onRetried: () => void;
}) {
    const [failure, setFailure] = useState('');
    const [sending, setSending] = useState(false);
    // A ref, as a second click can come before `sending` is rendered
    const busy = useRef(false);
    const dialog = useRef<HTMLDialogElement>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    /** Whether the press began outside, so that selecting text does not close it. */
    const outside = useRef(false);

    useEffect(() => {
        const element = dialog.current;
        if (!element) return;
        // A modal one, which keeps the focus inside and closes on Esc
        if (open && !element.open) element.showModal();
        else if (!open && element.open) element.close();
    }, [open]);

    async function retry(publication: string) {
        if (busy.current) return;
        busy.current = true;
        setSending(true);
        setFailure('');
        // The button goes away once the load starts
        heading.current?.focus();
        const reply = await startLoad(publication);
        if (!reply.ok) setFailure(reply.message);
        busy.current = false;
        setSending(false);
        onRetried();
    }

    return (
        <dialog
            className="drawer"
            ref={dialog}
            aria-labelledby="drawer-heading"
            onClose={() => {
                setFailure('');
                onClose();
            }}
            // Only the backdrop's events have the dialog itself as their target, as its content fills it
            onPointerDown={(event) => {
                outside.current = event.target === event.currentTarget;
            }}
            onClick={(event) => {
                if (outside.current && event.target === event.currentTarget) event.currentTarget.close();
            }}
        >
            <div className="drawer-content">
                <div className="drawer-head">
                    <h2 id="drawer-heading" ref={heading} tabIndex={-1}>
                        Notifications
                    </h2>
                    <button type="button" className="close" aria-label="Close" onClick={() => dialog.current?.close()}>
                        <CloseIcon />
                    </button>
                </div>
                <p role="alert" className="message problem">
                    {failure || problem}
                    {signedOut && (
                        <>
                            {' '}
                            <a href="/auth/github">Sign in again</a>
                        </>
                    )}
                </p>
                {!jobs && !problem && <p className="notice">Reading the list…</p>}
                {jobs?.length === 0 && <p className="notice">No publication has been loaded from the app yet.</p>}
                <ul className="publications">
                    {drawerJobs(jobs ?? []).map((job) => {
                        const title = catalog.find(({ number }) => number === job.publication)?.title;
                        return (
                            <li key={job.id}>
                                <Cover number={job.publication} />
                                <div>
                                    <h3>{title ?? `Publication ${job.publication}`}</h3>
                                    {isActive(job) ? (
                                        <Progress job={job} now={now} />
                                    ) : (
                                        <>
                                            <p className={job.status === 'failed' ? 'failure' : undefined}>
                                                {outcomeOf(job)}
                                            </p>
                                            {job.finishedAt && (
                                                <p className="notice">
                                                    <time dateTime={job.finishedAt}>
                                                        {agoLabel(job.finishedAt, now)}
                                                    </time>
                                                </p>
                                            )}
                                        </>
                                    )}
                                    {canRetry(job, jobs ?? []) && (
                                        <div className="actions">
                                            <button
                                                type="button"
                                                className="secondary"
                                                aria-disabled={sending}
                                                onClick={() => retry(job.publication)}
                                            >
                                                Try again
                                                <span className="visually-hidden">: Publication {job.publication}</span>
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </li>
                        );
                    })}
                </ul>
            </div>
        </dialog>
    );
}
