/** The longest a passage's text may be, in characters. */
export const MAX_PASSAGE_LENGTH = 2000;

// Whitespace after closing punctuation, unless a lowercase letter follows (as in "e.g. the")
const SENTENCE_BREAK = /(?<=[.!?]["'”’)\]]*)\s+(?![\sa-z])/;

export type Section = {
    /** Outermost first. */
    headings: string[];
    url: string;
    /** Paragraphs separated by a blank line. */
    text: string;
};

export type Publication = {
    /** For example "501". */
    number: string;
    title: string;
    taxYear: number;
    sections: Section[];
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
    for (const { headings, url, text } of sections) {
        for (const passageText of splitText(text)) {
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
type Piece = { text: string; separator: '\n\n' | '\n' | ' ' };

/** Packs a section's paragraphs, in order, into texts no longer than the limit. */
function splitText(text: string): string[] {
    const texts: string[] = [];
    let current = '';
    const paragraphs = text.split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter(Boolean);
    for (const paragraph of paragraphs) {
        for (const { text: piece, separator } of splitParagraph(paragraph)) {
            const joined = current + separator + piece;
            if (current && joined.length <= MAX_PASSAGE_LENGTH) {
                current = joined;
            } else {
                if (current) texts.push(current);
                current = piece;
            }
        }
    }
    if (current) texts.push(current);
    return texts;
}

/** The paragraph itself if it fits, else its lines (such as a table's rows), cutting any that don't fit. */
function splitParagraph(paragraph: string): Piece[] {
    if (paragraph.length <= MAX_PASSAGE_LENGTH) return [{ text: paragraph, separator: '\n\n' }];
    return paragraph.split('\n').flatMap((line, lineNumber) =>
        splitLine(line).map((text, index): Piece => ({
            text,
            separator: index > 0 ? ' ' : lineNumber > 0 ? '\n' : '\n\n'
        }))
    );
}

/** The line itself if it fits, else its sentences, with any that don't fit cut into words. */
function splitLine(line: string): string[] {
    if (line.length <= MAX_PASSAGE_LENGTH) return [line];
    return line
        .split(SENTENCE_BREAK)
        .flatMap((sentence) =>
            sentence.length <= MAX_PASSAGE_LENGTH ? [sentence] : sentence.split(/\s+/).flatMap(splitWord)
        );
}

/** The word itself if it fits, else parts of it that do. */
function splitWord(word: string): string[] {
    const parts: string[] = [];
    for (let start = 0; start < word.length; start += MAX_PASSAGE_LENGTH) {
        parts.push(word.slice(start, start + MAX_PASSAGE_LENGTH));
    }
    return parts;
}
