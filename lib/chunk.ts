import { readFootnote, readFootnotes, referredFootnotes, withFootnotes, type Footnote } from './footnotes.ts';

/** The longest a passage's text may be, in characters. */
export const MAX_PASSAGE_LENGTH = 2000;

/** The most characters of footnotes that a table's row takes with it, or that rows are packed with. */
export const MAX_FOOTNOTES_LENGTH = MAX_PASSAGE_LENGTH / 2;

/** The least room that what is repeated with a table's rows must leave in a passage for them. */
const MIN_ROW_ROOM = 500;

// Whitespace after closing punctuation, unless a lowercase letter follows (as in "e.g. the")
const SENTENCE_BREAK = /(?<=[.!?]["'”’)\]]*)\s+(?![\sa-z])/;

export type Section = {
    /** Outermost first. */
    headings: string[];
    url: string;
    /** Paragraphs separated by a blank line. */
    text: string;
    /** The tables in the text that have a caption, header rows, a note or footnote markers. */
    tables?: Table[];
};

/** Where a table is in a section's text, counted in lines. */
export type Table = {
    /** The line it starts on, from 0. */
    start: number;
    /** How many lines it has. */
    lines: number;
    /** How many of its first lines are its caption and header rows. */
    headerLines: number;
    /** How many of those are a note that must go with every row, even if the rest of them can't. */
    noteLines?: number;
};

/**
 * How a publication is dated: by its tax year, or else by its revision date, as "12/2025". A
 * revision date is not a tax year: a publication revised in 2025 may be for returns of later years.
 */
export type Dating = { taxYear: number; revision?: never } | { revision: string; taxYear?: never };

/** Only the date of something dated, with no key for the one it does not have. */
export function datingOf(dated: Dating): Dating {
    return dated.taxYear === undefined ? { revision: dated.revision } : { taxYear: dated.taxYear };
}

export type Publication = Dating & {
    /** For example "501". */
    number: string;
    title: string;
    sections: Section[];
    /** The notes added to its lookup tables (lib/lookup-table.ts). */
    lookupNotes?: string[];
};

export type Passage = Dating & {
    id: string;
    /** The publication's number. */
    publication: string;
    title: string;
    headings: string[];
    url: string;
    /** From 0, across the whole publication. */
    position: number;
    text: string;
};

/** Splits each section into passages. A passage never crosses a section boundary. */
export function chunkPublication(publication: Publication): Passage[] {
    const { number, title, sections } = publication;
    const dating = datingOf(publication);
    // "12/2025" as "rev2025-12", which cannot be taken for a tax year
    const date = dating.taxYear ?? `rev${dating.revision.split('/').reverse().join('-')}`;
    const passages: Passage[] = [];
    for (const { headings, url, text, tables } of sections) {
        for (const passageText of splitText(text, tables)) {
            const position = passages.length;
            passages.push({
                ...dating,
                id: `p${number}-${date}-${position}`,
                publication: number,
                title,
                headings,
                url,
                position,
                text: passageText
            });
        }
    }
    return passages;
}

/** A part of a paragraph, and what goes before it when it follows other text in a passage. */
type Piece = {
    text: string;
    separator: '\n\n' | '\n' | ' ';
    /** A table's caption and header rows, to go first when this part of a later row starts a passage. */
    header?: string;
    /** The footnotes that a passage holding this part must hold too. */
    footnotes: string[];
};

type NotedTable = Table & { footnotes: Footnote[] };

/**
 * Packs a section's paragraphs, in order, into texts no longer than the limit. A text whose table
 * rows refer to footnotes that it does not hold ends with them.
 */
function splitText(text: string, tables: Table[] = []): string[] {
    const lines = text.split('\n');
    const noted = tables.map((table): NotedTable => ({ ...table, footnotes: readFootnotes(lines, table) }));
    const texts: string[] = [];
    let current = '';
    // Those that the rows in `current` refer to
    let footnotes: string[] = [];
    let lineNumber = 0;
    // The blank lines between paragraphs are kept as blocks of their own, so that lines can be counted
    for (const block of text.split(/(\n\s*\n)/)) {
        const paragraph = block.trim();
        const firstLine = lineNumber + countLineBreaks(block.slice(0, block.length - block.trimStart().length));
        lineNumber += countLineBreaks(block);
        if (!paragraph) continue;
        for (const piece of splitParagraph(paragraph, firstLine, noted)) {
            const joined = current + piece.separator + piece.text;
            const needed = [...new Set([...footnotes, ...piece.footnotes])];
            const length = withFootnotes(joined, needed).length;
            if (current && length <= MAX_PASSAGE_LENGTH && length - joined.length <= MAX_FOOTNOTES_LENGTH) {
                current = joined;
                footnotes = needed;
            } else {
                if (current) texts.push(withFootnotes(current, footnotes));
                current = piece.header ? `${piece.header}\n${piece.text}` : piece.text;
                footnotes = piece.footnotes;
            }
        }
    }
    if (current) texts.push(withFootnotes(current, footnotes));
    return texts;
}

function countLineBreaks(text: string): number {
    return text.split('\n').length - 1;
}

/**
 * The paragraph itself if it fits with the footnotes that it refers to, else its lines (such as a
 * table's rows), cutting any that don't fit. A table's caption and header rows stay with its first
 * row, and go with each part of the rows after it, unless they are too long (repeatedLines). Then
 * only its note does, if it has one. The footnotes that a row or its header refers to go with
 * each part of the row, as far as MAX_FOOTNOTES_LENGTH and the room for the row allow.
 */
function splitParagraph(paragraph: string, firstLine: number, tables: NotedTable[]): Piece[] {
    const lines = paragraph.split('\n');
    const tableOf = (index: number) =>
        tables.find(({ start, lines }) => firstLine + index >= start && firstLine + index < start + lines);
    const all = lines.flatMap((line, index) =>
        readFootnote(line) ? [] : referredFootnotes(line, tableOf(index)?.footnotes ?? [], MAX_FOOTNOTES_LENGTH)
    );
    const whole = [...new Set(all)];
    if (withFootnotes(paragraph, whole).length <= MAX_PASSAGE_LENGTH) {
        return [{ text: paragraph, separator: '\n\n', footnotes: whole }];
    }

    const pieces: Piece[] = [];
    lines.forEach((line, index) => {
        const lineNumber = firstLine + index;
        const found = tableOf(index);
        const repeated = found && repeatedLines(lines.slice(found.start - firstLine), found);
        // Whether this is one of the repeated lines themselves, or a line below them
        const isRepeated = found && repeated && lineNumber < found.start + repeated.count;
        const header = isRepeated ? undefined : repeated?.text;
        const headerLength = header ? header.length + 1 : 0;
        // A footnote's own marker refers to nothing
        const referring = [header, readFootnote(line) ? undefined : line].filter(Boolean).join('\n');
        // A repeated line's footnotes are those of the rows that it goes with
        const footnotes = isRepeated
            ? []
            : referredFootnotes(
                  referring,
                  found?.footnotes ?? [],
                  Math.min(MAX_FOOTNOTES_LENGTH, MAX_PASSAGE_LENGTH - MIN_ROW_ROOM - headerLength)
              );
        const room = footnotes.reduce((left, { length }) => left - length - 1, MAX_PASSAGE_LENGTH - headerLength);
        const parts = splitLine(line, room).map((text, part): Piece => ({
            text,
            separator: part > 0 ? ' ' : index > 0 ? '\n' : '\n\n',
            header,
            footnotes
        }));
        if (header && found && repeated && lineNumber === found.start + repeated.count) {
            // One piece with the line after them, so that a passage does not end between them
            const [{ separator }] = pieces.splice(-repeated.count);
            parts[0] = { text: `${header}\n${parts[0].text}`, separator, footnotes };
        }
        pieces.push(...parts);
    });
    return pieces;
}

/**
 * The first lines of a table that go with its later rows: its note, caption and header rows if,
 * apart from the note, they take up no more than half of a passage, and with it they leave room for
 * the rows. Else its note, if it has one. `lines` start with the table's first. A note too long to
 * leave room for the rows is an error, rather than left out unnoticed.
 */
function repeatedLines(lines: string[], { headerLines, noteLines }: Table): { count: number; text: string } | undefined {
    const header = lines.slice(0, headerLines).join('\n');
    const note = lines.slice(0, noteLines ?? 0).join('\n');
    const limit = MAX_PASSAGE_LENGTH - MIN_ROW_ROOM;
    if (header && header.length - note.length <= MAX_PASSAGE_LENGTH / 2 && header.length <= limit) {
        return { count: headerLines, text: header };
    }
    if (!noteLines) return undefined;
    if (note.length > limit) {
        throw new Error(`A table's note is too long to go with its rows: ${note.length} characters, over ${limit}`);
    }
    return { count: noteLines, text: note };
}

/** The line itself if it fits, else its sentences, with any that don't fit cut into words. */
function splitLine(line: string, limit: number): string[] {
    if (line.length <= limit) return [line];
    return line
        .split(SENTENCE_BREAK)
        .flatMap((sentence) =>
            sentence.length <= limit ? [sentence] : sentence.split(/\s+/).flatMap((word) => splitWord(word, limit))
        );
}

/** The word itself if it fits, else parts of it that do. */
function splitWord(word: string, limit: number): string[] {
    const parts: string[] = [];
    for (let start = 0; start < word.length; start += limit) {
        parts.push(word.slice(start, start + limit));
    }
    return parts;
}
