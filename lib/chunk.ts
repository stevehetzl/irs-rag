/** The longest a passage's text may be, in characters. */
export const MAX_PASSAGE_LENGTH = 2000;

/** The least room that a table's note, repeated by itself, must leave in a passage for the rows. */
const MIN_ROW_ROOM = 500;

// Whitespace after closing punctuation, unless a lowercase letter follows (as in "e.g. the")
const SENTENCE_BREAK = /(?<=[.!?]["'”’)\]]*)\s+(?![\sa-z])/;

export type Section = {
    /** Outermost first. */
    headings: string[];
    url: string;
    /** Paragraphs separated by a blank line. */
    text: string;
    /** The tables in the text that have a caption, header rows or a note. */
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

export type Publication = {
    /** For example "501". */
    number: string;
    title: string;
    taxYear: number;
    sections: Section[];
    /** The notes added to its lookup tables (lib/lookup-table.ts). */
    lookupNotes?: string[];
};

export type Passage = {
    id: string;
    /** The publication's number. */
    publication: string;
    title: string;
    taxYear: number;
    headings: string[];
    url: string;
    /** From 0, across the whole publication. */
    position: number;
    text: string;
};

/** Splits each section into passages. A passage never crosses a section boundary. */
export function chunkPublication(publication: Publication): Passage[] {
    const { number, title, taxYear, sections } = publication;
    const passages: Passage[] = [];
    for (const { headings, url, text, tables } of sections) {
        for (const passageText of splitText(text, tables)) {
            const position = passages.length;
            passages.push({
                id: `p${number}-${taxYear}-${position}`,
                publication: number,
                title,
                taxYear,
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
};

/** Packs a section's paragraphs, in order, into texts no longer than the limit. */
function splitText(text: string, tables: Table[] = []): string[] {
    const texts: string[] = [];
    let current = '';
    let lineNumber = 0;
    // The blank lines between paragraphs are kept as blocks of their own, so that lines can be counted
    for (const block of text.split(/(\n\s*\n)/)) {
        const paragraph = block.trim();
        const firstLine = lineNumber + countLineBreaks(block.slice(0, block.length - block.trimStart().length));
        lineNumber += countLineBreaks(block);
        if (!paragraph) continue;
        for (const { text: piece, separator, header } of splitParagraph(paragraph, firstLine, tables)) {
            const joined = current + separator + piece;
            if (current && joined.length <= MAX_PASSAGE_LENGTH) {
                current = joined;
            } else {
                if (current) texts.push(current);
                current = header ? `${header}\n${piece}` : piece;
            }
        }
    }
    if (current) texts.push(current);
    return texts;
}

function countLineBreaks(text: string): number {
    return text.split('\n').length - 1;
}

/**
 * The paragraph itself if it fits, else its lines (such as a table's rows), cutting any that don't
 * fit. A table's caption and header rows stay with its first row, and go with each part of the rows
 * after it, unless they would take up over half of a passage. Then only its note does, if it has one.
 */
function splitParagraph(paragraph: string, firstLine: number, tables: Table[]): Piece[] {
    if (paragraph.length <= MAX_PASSAGE_LENGTH) return [{ text: paragraph, separator: '\n\n' }];
    const lines = paragraph.split('\n');
    const pieces: Piece[] = [];
    lines.forEach((line, index) => {
        const lineNumber = firstLine + index;
        const found = tables.find(({ start, lines }) => lineNumber >= start && lineNumber < start + lines);
        const repeated = found && repeatedLines(lines.slice(found.start - firstLine), found);
        // The table, if this line is below the lines of it that are repeated
        const table = found && repeated && lineNumber >= found.start + repeated.count ? found : undefined;
        const header = table && repeated?.text;
        const room = header ? MAX_PASSAGE_LENGTH - header.length - 1 : MAX_PASSAGE_LENGTH;
        const parts = splitLine(line, room).map((text, part): Piece => ({
            text,
            separator: part > 0 ? ' ' : index > 0 ? '\n' : '\n\n',
            header
        }));
        if (table && repeated && lineNumber === table.start + repeated.count) {
            // One piece with the line after them, so that a passage does not end between them
            const [{ separator }] = pieces.splice(-repeated.count);
            parts[0] = { text: `${header}\n${parts[0].text}`, separator };
        }
        pieces.push(...parts);
    });
    return pieces;
}

/**
 * The first lines of a table that go with its later rows: its caption and header rows if they take
 * up no more than half of a passage, else its note if it has one. `lines` start with the table's
 * first. A note too long to leave room for the rows is an error, rather than left out unnoticed.
 */
function repeatedLines(lines: string[], { headerLines, noteLines }: Table): { count: number; text: string } | undefined {
    const header = lines.slice(0, headerLines).join('\n');
    if (header && header.length <= MAX_PASSAGE_LENGTH / 2) return { count: headerLines, text: header };
    if (!noteLines) return undefined;
    const note = lines.slice(0, noteLines).join('\n');
    const limit = MAX_PASSAGE_LENGTH - MIN_ROW_ROOM;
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
