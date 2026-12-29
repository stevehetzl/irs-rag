'use client';

import { useEffect, useState } from 'react';
import type { JobView } from '../lib/load-view.ts';
import { toastText } from '../lib/notice-view.ts';
import { CloseIcon } from './icons.tsx';

/** How long a message about a load that succeeded stays. */
const TOAST_MS = 8000;

/** The short messages in the corner, about jobs that finished. */
export default function Toasts({
    jobs,
    onDismiss,
    onOpen
}: {
    jobs: JobView[];
    onDismiss: (id: number) => void;
    onOpen: () => void;
}) {
    return (
        // Always on the page: a screen reader may miss a region that arrives with its text
        <div className="toasts" role="status" aria-atomic="false">
            {jobs.map((job) => (
                <Toast key={job.id} job={job} onDismiss={onDismiss} onOpen={onOpen} />
            ))}
        </div>
    );
}

/** A failure stays until it is closed. Any other goes away, but not while it is pointed at or has the focus. */
function Toast({ job, onDismiss, onOpen }: { job: JobView; onDismiss: (id: number) => void; onOpen: () => void }) {
    const [pointed, setPointed] = useState(false);
    const [focused, setFocused] = useState(false);
    const failed = job.status === 'failed';
    const stays = failed || pointed || focused;

    useEffect(() => {
        if (stays) return;
        const timer = setTimeout(() => onDismiss(job.id), TOAST_MS);
        return () => clearTimeout(timer);
    }, [stays, job.id, onDismiss]);

    return (
        <div
            className={failed ? 'toast problem' : 'toast'}
            onPointerEnter={() => setPointed(true)}
            onPointerLeave={() => setPointed(false)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
        >
            <div>
                <p>{toastText(job)}</p>
                <button type="button" className="link" onClick={onOpen}>
                    See notifications
                </button>
            </div>
            <button type="button" className="close" aria-label="Close" onClick={() => onDismiss(job.id)}>
                <CloseIcon />
            </button>
        </div>
    );
}
