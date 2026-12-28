/**
 * Lookup tables, such as the EIC Table: rows that each give the amounts for a range. Search can't
 * tell one stretch of such a table's rows from another, and no row says what a column's largest
 * amount is. So each of these tables gets a note with its columns, those amounts and the range that
 * its rows cover, to go with all of its rows.
 */
import type { Section, Table } from './chunk.ts';

/** The fewest rows of ranges that make a table a lookup table. */
export const MIN_LOOKUP_ROWS = 10;

/** An amount by itself, or with a footnote marker. */
const AMOUNT = /^(\$?(\d{1,3}(?:,\d{3})+|\d+))(?: ?(?:\*+|\[[\d*†‡, ]+\]))?$/;

/** A footnote written in a cell, where an amount would be. */
const FOOTNOTE = /^[*†‡]/;

type Amount = { text: string; value: number };

/** A column of amounts: what its header cells say, outermost first, and its largest amount. */
type Column = { names: string[]; largest: Amount };

export type Lookup = {
    /** Where the first row's range starts, and where the last one ends. */
    from: Amount;
    to: Amount;
    /** What the header says of every column, such as what the amounts are. */
    shared: string[];
    columns: Column[];
};

/** A table as parsed, with what it looks up if it is a lookup table. */
export type ParsedTable = Table & { lookup?: Lookup };

export type ParsedSection = Omit<Section, 'tables'> & { tables?: ParsedTable[] };

/**
 * What a lookup table holds, or undefined for any other table. A lookup table has a header, then
 * rows that start with the two ends of a range, each range above the one before, and hold only
 * amounts, and footnotes in place of some, after them. `rows` are the table's cells.
 */
export function readLookup(rows: string[][]): Lookup | undefined {
    const header: string[][] = [];
    const ranges: (Amount | undefined)[][] = [];
    let from: Amount | undefined;
    let to: Amount | undefined;
    for (const row of rows) {
        // `Array.from` also fills the gaps a row can have
        const cells = Array.from(row, (cell) => cell ?? '');
        const amounts = cells.map(readAmount);
        const [low, high] = amounts;
        const isRange =
            cells.length > 2 &&
            low !== undefined &&
            high !== undefined &&
            low.value < high.value &&
            cells.slice(2).every((cell, column) => !cell || amounts[column + 2] || FOOTNOTE.test(cell)) &&
            amounts.slice(2).some(Boolean);
        if (isRange) {
            if (to && low.value < to.value) return undefined;
            from ??= low;
            to = high;
            ranges.push(amounts);
        } else if (!ranges.length && cells.length > 1) {
            // A cell by itself is a title or a note across the table, which names no column
            header.push(cells);
        }
    }
    if (!from || !to || ranges.length < MIN_LOOKUP_ROWS) return undefined;

    const width = Math.max(...ranges.map((row) => row.length));
    const columns: Column[] = [];
    for (let column = 2; column < width; column++) {
        const names = [...new Set(header.map((cells) => cells[column]).filter(Boolean))];
        const largest = largestOf(ranges.map((row) => row[column]));
        // Without a name for every column, a note would not say which amount is whose
        if (!names.length || !largest) return undefined;
        columns.push({ names, largest });
    }
    const shared =
        columns.length > 1 ? columns[0].names.filter((name) => columns.every(({ names }) => names.includes(name))) : [];
    const own = columns.map(({ names, largest }) => ({ names: names.filter((name) => !shared.includes(name)), largest }));
    if (own.some(({ names }) => !names.length)) return undefined;
    return { from, to, shared, columns: own };
}

/**
 * Adds a note to the top of each lookup table. Tables with the same column names are parts of one
 * table, so their note is about all of their rows. `notes` are the different notes that were added.
 */
export function addLookupNotes(sections: ParsedSection[]): { sections: Section[]; notes: string[] } {
    const whole = new Map<string, Lookup>();
    for (const { lookup } of sections.flatMap(({ tables = [] }) => tables)) {
        if (!lookup) continue;
        const key = columnNames(lookup);
        whole.set(key, merge(whole.get(key), lookup));
    }
    const notes = new Map([...whole].map(([key, lookup]) => [key, writeNote(lookup)]));

    const noted = sections.map(({ tables, ...section }): Section => {
        if (!tables) return section;
        const lines = section.text.split('\n');
        let added = 0;
        const moved = tables.map(({ lookup, ...table }): Table => {
            const start = table.start + added;
            const note = lookup && notes.get(columnNames(lookup));
            if (!note) return { ...table, start };
            // Indented like the table, which may be inside a list
            const indent = /^ */.exec(lines[start])?.[0] ?? '';
            lines.splice(start, 0, indent + note);
            added++;
            return { start, lines: table.lines + 1, headerLines: table.headerLines + 1, noteLines: 1 };
        });
        return { ...section, text: lines.join('\n'), tables: moved };
    });
    return { sections: noted, notes: [...notes.values()] };
}

function readAmount(cell: string): Amount | undefined {
    const match = AMOUNT.exec(cell);
    return match ? { text: match[1], value: Number(match[2].replaceAll(',', '')) } : undefined;
}

function largestOf(amounts: (Amount | undefined)[]): Amount | undefined {
    let largest: Amount | undefined;
    for (const amount of amounts) {
        if (amount && (!largest || amount.value > largest.value)) largest = amount;
    }
    return largest;
}

function columnNames({ shared, columns }: Lookup): string {
    return JSON.stringify([shared, columns.map(({ names }) => names)]);
}

/** Two parts of one table as one. Both have the same columns. */
function merge(first: Lookup | undefined, second: Lookup): Lookup {
    if (!first) return second;
    return {
        from: second.from.value < first.from.value ? second.from : first.from,
        to: second.to.value > first.to.value ? second.to : first.to,
        shared: first.shared,
        columns: first.columns.map(({ names, largest }, index) => {
            const other = second.columns[index].largest;
            return { names, largest: other.value > largest.value ? other : largest };
        })
    };
}

/** The note, with columns that differ only in their last name listed together. */
function writeNote({ from, to, shared, columns }: Lookup): string {
    const groups = new Map<string, string[]>();
    for (const { names, largest } of columns) {
        const outer = names.slice(0, -1).join(' ');
        groups.set(outer, [...(groups.get(outer) ?? []), `${names.at(-1)}: ${largest.text}`]);
    }
    const listed = [...groups]
        .map(([outer, list]) => (outer ? `${outer} [${list.join('; ')}]` : list.join('; ')))
        .join(', ');
    const about = shared.length ? ` (${shared.join(' ')})` : '';
    return (
        '(Note added when this publication was loaded, not its own wording. This lookup table has rows for ' +
        `amounts of at least ${from.text} and less than ${to.text}. After the two ends of its range, each row ` +
        `has these columns in this order${about}, shown with the largest amount each holds in any row of the ` +
        `whole table: ${listed}.)`
    );
}
