import type { AnswerPart, AnswerSource } from './answer.ts';

export type CitedPart = {
    text: string;
    /** The whitespace that ended the text, to be shown after the citations. */
    space: string;
    /** The numbers of the sources this part cites, lowest first. */
    citations: number[];
};

export type NumberedSource = AnswerSource & { number: number };

/**
 * Numbers an answer's sources from 1, in the order the answer first cites them, so that a source
 * cited again keeps its number. A cited id with no source gets no number, and a source that no part
 * cites is left out.
 */
export function numberCitations(
    parts: AnswerPart[],
    sources: AnswerSource[]
): { parts: CitedPart[]; sources: NumberedSource[] } {
    const byId = new Map(sources.map((source) => [source.id, source]));
    const numbered = new Map<string, NumberedSource>();
    const citedParts = parts.map(({ text, passageIds }) => {
        const citations = new Set<number>();
        for (const id of passageIds) {
            const source = byId.get(id);
            if (!source) continue;
            const entry = numbered.get(id) ?? { ...source, number: numbered.size + 1 };
            numbered.set(id, entry);
            citations.add(entry.number);
        }
        const trimmed = text.trimEnd();
        return { text: trimmed, space: text.slice(trimmed.length), citations: [...citations].sort((a, b) => a - b) };
    });
    return { parts: citedParts, sources: [...numbered.values()] };
}

/** A source's date, as it is shown. A revision date is never shown as a tax year. */
export function dateLabel({ taxYear, revision }: Pick<AnswerSource, 'taxYear' | 'revision'>): string {
    return revision ? `Revised ${revision}` : `Tax year ${taxYear}`;
}

/** The address to link to, if it is a page on https://www.irs.gov/, and otherwise null. */
export function irsUrl(url: string): string | null {
    try {
        const { href } = new URL(url);
        return href.startsWith('https://www.irs.gov/') ? href : null;
    } catch {
        return null;
    }
}
