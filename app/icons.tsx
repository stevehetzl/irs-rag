import type { ReactNode } from 'react';

// Drawn here, so that no icon package is needed. All are decoration beside their own words, so
// they're hidden from screen readers. `className="lit"` is the part in the marker's colour.

function Icon({ children }: { children: ReactNode }) {
    return (
        <svg className="icon" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
            {children}
        </svg>
    );
}

/** A page cut into strips. */
export function SplitIcon() {
    return (
        <Icon>
            <path d="M7 4h18v5H7zM7 23h18v5H7z" />
            <path className="lit" d="M7 13.5h18v5H7z" />
        </Icon>
    );
}

/** Passages as points in space. */
export function IndexIcon() {
    return (
        <Icon>
            <path d="M5 4v23h23" />
            <circle cx="11" cy="20" r="2" />
            <circle cx="14" cy="11" r="2" />
            <circle cx="24" cy="19" r="2" />
            <circle className="lit" cx="22" cy="9" r="2.5" />
        </Icon>
    );
}

/** The points nearest to the question. */
export function SearchIcon() {
    return (
        <Icon>
            <circle cx="14" cy="14" r="9.5" />
            <path d="M21 21l7 7" />
            <circle className="lit" cx="11.5" cy="12" r="1.75" />
            <circle className="lit" cx="17" cy="15.5" r="1.75" />
        </Icon>
    );
}

/** A written answer with a line marked, as in the logo. */
export function AnswerIcon() {
    return (
        <Icon>
            <path d="M6 4h14l6 6v18H6zM20 4v6h6" />
            <path d="M11 14h7M11 23h10" />
            <path className="lit" d="M10.5 17h11v3h-11z" />
        </Icon>
    );
}

export function BellIcon() {
    return (
        <Icon>
            <path d="M7 23h18l-2.5-4v-6a6.5 6.5 0 0 0-13 0v6zM13 27a3 3 0 0 0 6 0M16 6.5V4" />
        </Icon>
    );
}

export function CloseIcon() {
    return (
        <Icon>
            <path d="M9 9l14 14M23 9L9 23" />
        </Icon>
    );
}

export function GitHubIcon() {
    return (
        <svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor" aria-hidden="true">
            <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
        </svg>
    );
}
