/**
 * A table's footnotes: the lines that explain the markers in its rows, such as "[2]". They are rows of
 * the table itself or the lines right after it.
 */
import type { Table } from './chunk.ts';

export type Footnote = {
    /** The markers it explains, without brackets. */
    markers: string[];
    /** Its line, without indentation. */
    text: string;
};

/** One marker or several, as in "[3, 4]". */
const MARKER = String.raw`\[([\d*†‡]+(?:\s*,\s*[\d*†‡]+)*)\]`;
const ANY_MARKER = new RegExp(MARKER, 'g');
/** A line that starts with a marker and goes on, possibly as a list item. */
const FOOTNOTE_START = new RegExp(String.raw`^(?:(?:-|\d+\.) )?${MARKER}\s*\S`);
/** A marker after the end of a sentence, where one line holds several footnotes. */
const NEXT_FOOTNOTE = new RegExp(String.raw`(?<=[.!?]["'”’)]*\s)${MARKER}`, 'g');

export function hasMarker(text: string): boolean {
    return markersIn(text).length > 0;
}

/** The footnote that the line is, if it is one. A line with cells is a row, not a footnote. */
export function readFootnote(line: string): Footnote | undefined {
    const text = line.trim();
    const first = FOOTNOTE_START.exec(text);
    if (!first || text.includes(' | ')) return undefined;
    const later = [...text.matchAll(NEXT_FOOTNOTE)].map((match) => match[1]);
    return { markers: [first[1], ...later].flatMap(splitMarkers), text };
}

/** The footnotes of the table: among its own lines, and on those that follow it up to any other text. */
export function readFootnotes(lines: string[], table: Table): Footnote[] {
    const footnotes: Footnote[] = [];
    for (let index = table.start; index < lines.length; index++) {
        const footnote = readFootnote(lines[index]);
        if (footnote) footnotes.push(footnote);
        else if (index >= table.start + table.lines && lines[index].trim()) break;
    }
    return footnotes;
}

/**
 * The footnotes that the text refers to, in their own order, as many as fit in `limit` characters,
 * each with its line break. One too long for what is left is passed over.
 */
export function referredFootnotes(text: string, footnotes: Footnote[], limit: number): string[] {
    const referred = new Set(markersIn(text));
    const chosen: string[] = [];
    let left = limit;
    for (const footnote of footnotes) {
        const length = footnote.text.length + 1;
        if (length <= left && footnote.markers.some((marker) => referred.has(marker))) {
            chosen.push(footnote.text);
            left -= length;
        }
    }
    return chosen;
}

/** The text, then each of the footnotes that is not already a line of it. */
export function withFootnotes(text: string, footnotes: string[]): string {
    const lines = new Set(text.split('\n').map((line) => line.trim()));
    return [text, ...footnotes.filter((footnote) => !lines.has(footnote))].join('\n');
}

function markersIn(text: string): string[] {
    return [...text.matchAll(ANY_MARKER)].flatMap((match) => splitMarkers(match[1]));
}

function splitMarkers(markers: string): string[] {
    return markers.split(',').map((marker) => marker.trim());
}
