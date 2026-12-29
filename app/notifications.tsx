'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { markSeen, readJobs } from '../lib/documents-client.ts';
import { createWatcher, type Watcher } from '../lib/job-poller.ts';
import type { JobView } from '../lib/load-view.ts';
import { readMe } from '../lib/me-client.ts';
import { bellLabel, newlyFinished, pollDelay, unseenIds } from '../lib/notice-view.ts';
import { BellIcon } from './icons.tsx';
import Drawer from './drawer.tsx';
import Toasts from './toasts.tsx';

type Notifications = {
    /** Whether there is a bell to show: only for the signed-in owner. */
    shown: boolean;
    /** The finished jobs not seen yet. */
    count: number;
    openDrawer: () => void;
    /** Takes the bell, which gets the focus back when the drawer closes. */
    setBell: (bell: HTMLButtonElement | null) => void;
    /** To be called when a page starts a load, so that it is watched. */
    loadStarted: () => void;
    /** Goes up with each load that the drawer starts, so that a page can read the jobs again. */
    retried: number;
};

const Context = createContext<Notifications>({
    shown: false,
    count: 0,
    openDrawer: () => {},
    setBell: () => {},
    loadStarted: () => {},
    retried: 0
});

export const useNotifications = () => useContext(Context);

/**
 * Watches the owner's loads, wherever they are in the app, and holds the drawer and the short
 * messages. For a visitor it reads no jobs and shows nothing. `catalog` gives the titles.
 */
export default function NotificationsProvider({
    catalog,
    children
}: {
    catalog: { number: string; title: string }[];
    children: ReactNode;
}) {
    const [owner, setOwner] = useState(false);
    const [signedOut, setSignedOut] = useState(false);
    /** Null until they were first read. */
    const [jobs, setJobs] = useState<JobView[] | null>(null);
    const [now, setNow] = useState(0);
    const [problem, setProblem] = useState('');
    const [open, setOpen] = useState(false);
    /** The finished jobs that the short messages are about. */
    const [toasts, setToasts] = useState<JobView[]>([]);
    /** The jobs that were marked as seen here, which an earlier reading doesn't say. */
    const [marked, setMarked] = useState<ReadonlySet<number>>(new Set());
    const [retried, setRetried] = useState(0);

    const watcher = useRef<Watcher>(null);
    const last = useRef<JobView[] | null>(null);
    const openNow = useRef(false);
    const bell = useRef<HTMLButtonElement | null>(null);

    useEffect(() => {
        readMe().then((me) => setOwner(!!me?.login));
    }, []);

    useEffect(() => {
        if (!owner) return;
        const made = createWatcher({
            async read() {
                const reply = await readJobs();
                if (!reply.ok) {
                    setProblem(reply.message);
                    if (reply.signedOut) {
                        setSignedOut(true);
                        setToasts([]);
                        made.stop();
                    }
                    return;
                }
                const list = reply.value.jobs;
                const finished = newlyFinished(last.current, list);
                last.current = list;
                setJobs(list);
                setNow(reply.value.now);
                setProblem('');
                // The drawer shows them itself
                if (finished.length && !openNow.current) setToasts((before) => [...before, ...finished]);
            },
            delay: () => pollDelay(last.current ?? [], openNow.current),
            hidden: () => document.hidden
        });
        const changed = () => made.replan();
        document.addEventListener('visibilitychange', changed);
        watcher.current = made;
        made.poke();
        return () => {
            document.removeEventListener('visibilitychange', changed);
            made.stop();
        };
    }, [owner]);

    useEffect(() => {
        openNow.current = open;
        if (open) watcher.current?.poke();
        else watcher.current?.replan();
    }, [open]);

    // What the open drawer shows is seen, also a job that finishes while it is open
    useEffect(() => {
        if (!open || !jobs) return;
        const ids = unseenIds(jobs, marked);
        if (!ids.length) return;
        markSeen(ids).then((reply) => {
            if (reply.ok) setMarked((before) => new Set([...before, ...ids]));
        });
    }, [open, jobs, marked]);

    const openDrawer = useCallback(() => {
        setToasts([]);
        setOpen(true);
    }, []);
    const closed = useCallback(() => {
        setOpen(false);
        bell.current?.focus();
    }, []);
    const setBell = useCallback((button: HTMLButtonElement | null) => {
        bell.current = button;
    }, []);
    const loadStarted = useCallback(() => watcher.current?.poke(), []);
    const retry = useCallback(() => {
        setRetried((before) => before + 1);
        watcher.current?.poke();
    }, []);
    const dismiss = useCallback((id: number) => setToasts((before) => before.filter((job) => job.id !== id)), []);

    const value = {
        // With a session that ended, the drawer stays to say so until it is closed
        shown: owner && (!signedOut || open),
        count: unseenIds(jobs ?? [], marked).length,
        openDrawer,
        setBell,
        loadStarted,
        retried
    };

    return (
        <Context.Provider value={value}>
            {children}
            {owner && (
                <>
                    <Drawer
                        open={open}
                        jobs={jobs}
                        now={now}
                        catalog={catalog}
                        problem={problem}
                        signedOut={signedOut}
                        onClose={closed}
                        onRetried={retry}
                    />
                    <Toasts jobs={toasts} onDismiss={dismiss} onOpen={openDrawer} />
                </>
            )}
        </Context.Provider>
    );
}

/** The header's button that opens the drawer, with the number of finished jobs not seen yet. */
export function Bell() {
    const { shown, count, openDrawer, setBell } = useNotifications();
    if (!shown) return null;
    return (
        <button
            type="button"
            className="bell"
            ref={setBell}
            aria-label={bellLabel(count)}
            aria-haspopup="dialog"
            onClick={openDrawer}
        >
            <BellIcon />
            {count > 0 && (
                <span className="badge" aria-hidden="true">
                    {count}
                </span>
            )}
        </button>
    );
}
