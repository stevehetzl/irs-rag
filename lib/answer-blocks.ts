import type { CitedPart } from './citations.ts';

/** Some of an answer's words. `marked` ones cite a source, whose numbers follow the last of them. */
export type Inline = { text: string; marked: boolean; citations: number[] };

/** A list's `start` is its first item's number, or null in a bulleted one. */
export type AnswerBlock =
    | { kind: 'heading'; text: string }
    | { kind: 'paragraph'; inlines: Inline[] }
    | { kind: 'list'; start: number | null; items: ListItem[] };

/** `label` is what an item starts with before a colon, as in "Age: under 19". */
export type ListItem = { label: string | null; inlines: Inline[] };

/** The longest line that can be a heading, and the longest label of a list item. */
const MAX_HEADING = 90;
const MAX_LABEL = 48;

const BULLET = /^\s*[-•]\s+/;
const NUMBER = /^\s*\d{1,2}[.)]\s+/;

/**
 * The headings, paragraphs and lists of an answer. Claude writes plain text, in which a list is lines
 * that start with a hyphen or a number, and a heading is a line before a list that ends with a
 * colon. No words are lost but those markers.
 */
export function answerBlocks(parts: CitedPart[]): AnswerBlock[] {
    const lines = splitLines(parts).filter((line) => plain(line).trim());
    const blocks: AnswerBlock[] = [];
    for (const [index, line] of lines.entries()) {
        const text = plain(line);
        const marker = listMarker(text);
        if (marker) {
            // As written, since a list can go on after a line that isn't in it
            const start = NUMBER.test(text) ? parseInt(marker, 10) : null;
            const item = listItem(dropStart(line, marker.length));
            const last = blocks.at(-1);
            if (last?.kind === 'list' && (last.start === null) === (start === null)) last.items.push(item);
            else blocks.push({ kind: 'list', start, items: [item] });
        } else if (isHeading(line, lines[index + 1])) {
            blocks.push({ kind: 'heading', text: text.trim().slice(0, -1) });
        } else {
            blocks.push({ kind: 'paragraph', inlines: line });
        }
    }
    return blocks;
}

function listMarker(text: string): string | null {
    return (BULLET.exec(text) ?? NUMBER.exec(text))?.[0] ?? null;
}

/** Only a line without citations, so that none is dropped with it. */
function isHeading(line: Inline[], next: Inline[] | undefined): boolean {
    const text = plain(line).trim();
    return (
        text.length <= MAX_HEADING &&
        text.endsWith(':') &&
        !line.some(({ marked }) => marked) &&
        next !== undefined &&
        listMarker(plain(next)) !== null
    );
}

function listItem(inlines: Inline[]): ListItem {
    const [first] = inlines;
    const label = first && !first.marked ? /^([A-Z][^:.?!]*):(?=\s|$)/.exec(first.text)?.[1] : undefined;
    if (!label || label.length > MAX_LABEL) return { label: null, inlines };
    return { label, inlines: dropStart(inlines, label.length + 1) };
}

function plain(line: Inline[]): string {
    return line.map(({ text }) => text).join('');
}

/** The line without its first `count` characters, which can be spread over several inlines. */
function dropStart(line: Inline[], count: number): Inline[] {
    let left = count;
    return line.flatMap((inline) => {
        const text = inline.text.slice(left);
        left = Math.max(0, left - inline.text.length);
        return text || inline.citations.length ? [{ ...inline, text }] : [];
    });
}

function splitLines(parts: CitedPart[]): Inline[][] {
    const lines: Inline[][] = [[]];
    const add = (text: string, citations: number[]) => {
        const pieces = text.split('\n');
        for (const [index, piece] of pieces.entries()) {
            if (index > 0) lines.push([]);
            // The numbers go after the part's last words
            const numbers = index === pieces.length - 1 ? citations : [];
            if (piece || numbers.length) {
                lines.at(-1)!.push({ text: piece, marked: citations.length > 0, citations: numbers });
            }
        }
    };
    for (const { text, space, citations } of parts) {
        add(text, citations);
        add(space, []);
    }
    return lines;
}
