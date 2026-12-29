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
