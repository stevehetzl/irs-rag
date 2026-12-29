// Reads the jobs again and again while one is unfinished, and not while the tab is hidden.

export const POLL_MS = 1000;

export type PollerOptions = {
    /** Reads the jobs and shows them. True to read them again after a moment. */
    read: () => Promise<boolean>;
    /** Whether the tab is hidden. */
    hidden: () => boolean;
    delayMs?: number;
};

export type Poller = {
    /** Reads now, or once the read that is under way ends. Does nothing while the tab is hidden. */
    poke(): void;
    /** To be called when the tab is hidden or shown. */
    visibilityChanged(): void;
    stop(): void;
};

export function createPoller({ read, hidden, delayMs = POLL_MS }: PollerOptions): Poller {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reading = false;
    let again = false;
    let stopped = false;

    async function poll(): Promise<void> {
        clearTimeout(timer);
        if (stopped || hidden()) return;
        if (reading) {
            again = true;
            return;
        }
        reading = true;
        // Whatever asked for another read before this one is answered by it
        again = false;
        let more = false;
        try {
            more = await read();
        } finally {
            reading = false;
        }
        if (stopped || hidden()) return;
        if (again) await poll();
        else if (more) timer = setTimeout(() => void poll(), delayMs);
    }

    return {
        poke: () => void poll(),
        visibilityChanged() {
            if (hidden()) clearTimeout(timer);
            else void poll();
        },
        stop() {
            stopped = true;
            clearTimeout(timer);
        }
    };
}

export type WatcherOptions = {
    /** Reads the jobs and shows them. */
    read: () => Promise<void>;
    /** How long after the last reading the next one is due, which can change at any time. */
    delay: () => number;
    /** Whether the tab is hidden. */
    hidden: () => boolean;
};

export type Watcher = {
    /** Reads now, or once the read that is under way ends. Does nothing while the tab is hidden. */
    poke(): void;
    /** To be called when the delay may have changed, or the tab was hidden or shown. */
    replan(): void;
    stop(): void;
};

/**
 * Reads again and again for as long as the app is open, and not while the tab is hidden. Unlike a
 * poller, showing the tab reads at once only when a reading is due.
 */
export function createWatcher({ read, delay, hidden }: WatcherOptions): Watcher {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reading = false;
    let again = false;
    let stopped = false;
    /** When the last reading ended. */
    let last: number | null = null;

    function replan(): void {
        clearTimeout(timer);
        // A reading that is under way plans the next one as it ends
        if (stopped || hidden() || reading) return;
        const wait = last === null ? 0 : Math.max(0, last + delay() - Date.now());
        timer = setTimeout(() => void poll(), wait);
    }

    async function poll(): Promise<void> {
        clearTimeout(timer);
        if (stopped || hidden()) return;
        if (reading) {
            again = true;
            return;
        }
        reading = true;
        again = false;
        try {
            await read();
        } finally {
            reading = false;
            last = Date.now();
        }
        if (again) await poll();
        else replan();
    }

    return {
        poke: () => void poll(),
        replan,
        stop() {
            stopped = true;
            clearTimeout(timer);
        }
    };
}
