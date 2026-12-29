import { load, type CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import type { Publication } from './chunk.ts';
import { hasMarker } from './footnotes.ts';
import { addLookupNotes, readLookup, type ParsedSection, type ParsedTable } from './lookup-table.ts';

/** Elements that are no part of a publication's text. */
const DROPPED = [
    'script',
    'style',
    'noscript',
    'template',
    'svg',
    'iframe',
    'form',
    'button',
    'nav',
    'header',
    'footer',
    '[role="navigation"]',
    '[role="banner"]',
    '[role="contentinfo"]',
    // A table of contents
    '.toc',
    // The contents beside a publication on irs.gov, known by the items that open and close. The
    // cross-references in the text are links of the same class, but never do.
    'ul:has(> li > a.xmlbc-link[data-toggle="collapse"])',
    // The title page's "For use in preparing 2025 Returns"
    '.titlepage .pubdate'
].join(', ');

/** The text of a superscript that marks a footnote, unlike an ordinal's "st". */
const FOOTNOTE_MARKER = /^\[?\s*([\d*†‡]+(?:\s*,\s*[\d*†‡]+)*)\s*\]?$/;

/** A table's number, such as "Table 10-3.", that starts a text and has its title right against it. */
const UNSPACED_TABLE_NUMBER = /^Table \d+(?:[-–]\d+)*\.(?=\p{Lu}|(?:19|20)\d\d(?!\d))/u;

/** Elements that end the paragraph before them and their own. Lists and tables are read separately. */
const BLOCKS = new Set(
    'address article aside blockquote body caption dd details dialog div dl dt fieldset figcaption figure hr li main p pre section summary'.split(' ')
);

type Heading = { level: number; text: string; anchor?: string };
/** A paragraph, list or table as text, with where its tables are in it. */
type Text = { text: string; tables: ParsedTable[] };
type Block = Text | Heading;

/** Reads a publication's web page. `url` is the page's address, which sections link into. */
export function parsePublication(html: string, number: string, url: string): Publication {
    const $ = load(html);
    const titlePattern = new RegExp(`^Publication ${number}(?![\\w-])\\s*(?:\\(([^)]*)\\))?[\\s,:–—-]*(.*)$`, 'i');

    // Read before anything is dropped: the page's h1 may be inside a header element
    const names = $('h1, head > title')
        .toArray()
        .map((element) => titlePattern.exec(flatten($, element).replace(/\s*\|\s*Internal Revenue Service$/i, '')));
    const title = names.find((match) => match?.[2])?.[2];
    if (!title) throw new Error(`No title found for Publication ${number} at ${url}`);
    // In brackets after the number: a tax year, "(2025)", or else a revision date, "(12/2025)"
    const dates = names.map((match) => match?.[1] ?? '');
    const year = dates.find((date) => /^\d{4}$/.test(date));
    const revision = dates.find((date) => /^(0[1-9]|1[0-2])\/\d{4}$/.test(date));
    const dating = year ? { taxYear: Number(year) } : revision ? { revision } : undefined;
    if (!dating) throw new Error(`No tax year or revision date found for Publication ${number} at ${url}`);

    $(DROPPED).remove();
    captionTitles($);
    const main = $('main, [role="main"]').first();

    const sections: ParsedSection[] = [];
    const open: Heading[] = [];
    let paragraphs: Text[] = [];
    const endSection = () => {
        if (!paragraphs.length) return;
        const anchor = open.at(-1)?.anchor;
        const { text, tables } = joinTexts(paragraphs, '\n\n');
        sections.push({
            headings: open.map((heading) => heading.text),
            url: anchor ? withAnchor(url, anchor) : url,
            text,
            ...(tables.length > 0 && { tables })
        });
        paragraphs = [];
    };
    for (const block of readBlocks($, (main.length ? main : $('body')).toArray())) {
        if (!('level' in block)) {
            paragraphs.push(block);
        } else if (titlePattern.exec(block.text)?.[2] !== title) {
            // Any heading but the page's own title, which is not part of a section's headings
            endSection();
            while (open.length && open[open.length - 1].level >= block.level) open.pop();
            open.push(block);
        }
    }
    endSection();
    // Text with no heading anywhere is more likely an error page than a publication
    if (!sections.some((section) => section.headings.length)) {
        throw new Error(`No sections found for Publication ${number} at ${url}`);
    }

    const noted = addLookupNotes(sections);
    return {
        number,
        title,
        ...dating,
        sections: noted.sections,
        ...(noted.notes.length > 0 && { lookupNotes: noted.notes })
    };
}

/**
 * Makes a table's title that is outside it, as in <div class="table"><p class="title">, a caption of
 * the table, so that it is repeated with the header rows when the table is split over passages.
 */
function captionTitles($: CheerioAPI): void {
    for (const title of $('div.table > p.title').toArray()) {
        const table = $(title).parent().find('table').first();
        if (table.length) table.prepend($('<caption></caption>').append(title));
    }
}

/** The nodes' paragraphs, lists, tables and headings, in document order. */
function readBlocks($: CheerioAPI, nodes: AnyNode[]): Block[] {
    const blocks: Block[] = [];
    let inline = '';
    // An empty <a id> or <a name> with no text after it yet, which belongs to a heading that follows
    let anchor: string | undefined;

    const endParagraph = () => {
        const text = collapse(inline);
        if (text) blocks.push({ text, tables: [] });
        inline = '';
    };
    const add = (block: Block) => {
        endParagraph();
        if (block.text) {
            blocks.push(block);
            anchor = undefined;
        }
    };
    const visit = (node: AnyNode) => {
        if (!('attribs' in node)) {
            // Text, as opposed to a comment
            if (node.nodeType === 3 && 'data' in node) {
                inline += node.data;
                if (node.data.trim()) anchor = undefined;
            }
            return;
        }
        const { name, attribs, children } = node;
        const level = /^h([1-6])$/.exec(name)?.[1];
        if (level) {
            const text = flatten($, node);
            if (text) add({ level: Number(level), text, anchor: headingAnchor($, node) ?? anchor });
        } else if (name === 'ul' || name === 'ol') {
            add(listText($, node));
        } else if (name === 'table') {
            add(tableText($, node));
        } else if (name === 'sup' && footnoteMarker($, node)) {
            // Set apart, so that it does not read as more digits of an amount before it
            inline += ` [${footnoteMarker($, node)}]`;
            anchor = undefined;
        } else if (name === 'br') {
            inline += ' ';
        } else if (name === 'a' && !attribs.href && (attribs.id || attribs.name) && !$(node).text().trim()) {
            anchor = attribs.id || attribs.name;
        } else if (BLOCKS.has(name)) {
            endParagraph();
            children.forEach(visit);
            endParagraph();
        } else {
            children.forEach(visit);
        }
    };

    nodes.forEach(visit);
    endParagraph();
    return blocks;
}

/** The heading's own id, or that of an anchor inside it. */
function headingAnchor($: CheerioAPI, heading: Element): string | undefined {
    const inside = $(heading).find('a:not([href])').filter('[id], [name]').first();
    return heading.attribs.id || inside.attr('id') || inside.attr('name');
}

/** What a superscript says, without brackets, if it marks a footnote. */
function footnoteMarker($: CheerioAPI, sup: Element): string | undefined {
    return FOOTNOTE_MARKER.exec($(sup).text().trim())?.[1];
}

/** All of an element's text on one line. */
function flatten($: CheerioAPI, element: Element): string {
    return collapse(readBlocks($, element.children).map((block) => block.text).join(' '));
}

/** One line per item, with what an item holds after its first line indented. */
function listText($: CheerioAPI, list: Element): Text {
    let next = Number(list.attribs.start ?? 1);
    const items = list.children.flatMap((child) => {
        if (!('attribs' in child)) return [];
        const isItem = child.name === 'li';
        // A heading in an item is a line like any other
        const inside = readBlocks($, isItem ? child.children : [child]).map((block) =>
            'level' in block ? { text: block.text, tables: [] } : block
        );
        const { text, tables } = joinTexts(inside, '\n');
        if (!text) return [];
        const marker = !isItem ? '  ' : list.name === 'ol' ? `${next++}. ` : '- ';
        return [{ text: marker + text.replaceAll('\n', '\n  '), tables }];
    });
    return joinTexts(items, '\n');
}

/** The caption, then one line per row, with cells separated by " | ". */
function tableText($: CheerioAPI, table: Element): Text {
    const captions = $(table).children('caption').toArray().map((element) => flatten($, element)).filter(Boolean);
    const rows = tableRows($, table)
        .filter(({ line }) => line);
    const lines = [...captions, ...rows.map(({ line }) => line)];
    // Only the header rows above all the others
    const firstBodyRow = rows.findIndex(({ inHead }) => !inHead);
    const headerLines = captions.length + (firstBodyRow === -1 ? rows.length : firstBodyRow);
    const lookup = readLookup(rows.map(({ cells }) => cells));
    const text = lines.join('\n');
    // A table with footnote markers is listed too, so that its footnotes can be kept with its rows
    const listed = headerLines || lookup || hasMarker(text);
    return {
        text,
        tables: listed ? [{ start: 0, lines: lines.length, headerLines, ...(lookup && { lookup }) }] : []
    };
}

/** The texts one after another, with their tables where they end up. */
function joinTexts(texts: Text[], separator: '\n' | '\n\n'): Text {
    const tables: ParsedTable[] = [];
    let line = 0;
    for (const { text, tables: own } of texts) {
        tables.push(...own.map((table) => ({ ...table, start: table.start + line })));
        // The next text starts after this one's lines, and after the blank line if there is one
        line += text.split('\n').length + separator.length - 1;
    }
    return { text: texts.map(({ text }) => text).join(separator), tables };
}

/** A cell of a table. Each column that it covers holds this same object. */
type Cell = { text: string };

/** A cell that reaches down into this many more rows. */
type Spanning = { cell: Cell; rows: number };

/** A row's cells by column, the line it is written as, and whether it is in the table's thead. */
type Row = { cells: string[]; line: string; inHead: boolean };

/**
 * Each row's cells by column, where a cell that spans rows or columns is repeated in each one it
 * covers. So does the row's line, except in the thead (headerLine).
 */
function tableRows($: CheerioAPI, table: Element): Row[] {
    const result: Row[] = [];
    // By column, the cells from the rows above that cover the next one too
    let spanning: Spanning[] = [];
    let group: Element['parent'] = null;
    const rows = $(table)
        .find('tr')
        // Not the rows of a table inside a cell: those are part of the cell's text
        .filter((_, row) => $(row).closest('table')[0] === table)
        .toArray();
    for (const row of rows) {
        // A span ends with its thead, tbody or tfoot
        if (row.parent !== group) spanning = [];
        group = row.parent;

        const cells: Cell[] = [];
        const below: Spanning[] = [];
        spanning.forEach(({ cell, rows }, column) => {
            cells[column] = cell;
            if (rows > 1) below[column] = { cell, rows: rows - 1 };
        });
        const own = $(row)
            .children('th, td')
            .toArray()
            .map((cell) => ({ text: flatten($, cell), ...cellSpan(cell) }));
        // One cell by itself, such as a subheading or a note across the table, is written once
        const alone = own.length === 1 && !spanning.length;
        let column = 0;
        for (const { text, rowspan, colspan } of own) {
            while (cells[column] !== undefined) column++;
            const cell = { text };
            for (let covered = 0; covered < colspan; covered++, column++) {
                cells[column] = cell;
                if (rowspan > 1) below[column] = { cell, rows: rowspan - 1 };
            }
        }
        spanning = below;
        // A row with no text of its own adds nothing to the rows above
        if (own.some(({ text }) => text)) {
            // `map` keeps the gaps a row can have
            const texts = alone ? [own[0].text] : cells.map((cell) => cell.text);
            const inHead = $(row).parent().is('thead');
            const line = inHead && !alone ? headerLine(cells) : texts.join(' | ').trim();
            result.push({ cells: texts, line, inHead });
        }
    }
    return result;
}

/**
 * A header row's line, with a heading that spans columns named once, followed by which columns those
 * are. Written in each of them, long headings would leave no room to repeat the header with the rows.
 */
function headerLine(cells: Cell[]): string {
    // Unlike `map`, `Array.from` also visits the gaps a row can have
    return Array.from(cells, (cell, column) => {
        // An empty cell stays in every column it covers, so that the cells after it keep their places
        if (!cell?.text) return '';
        if (cells[column - 1] === cell) return undefined;
        const last = cells.lastIndexOf(cell);
        return last > column ? `${cell.text} (columns ${column + 1}–${last + 1})` : cell.text;
    })
        .filter((part) => part !== undefined)
        .join(' | ')
        .trim();
}

/** How many rows and columns a cell covers, within the limits browsers put on them. */
function cellSpan({ attribs }: Element): { rowspan: number; colspan: number } {
    const rowspan = Number.parseInt(attribs.rowspan ?? '', 10);
    const colspan = Number.parseInt(attribs.colspan ?? '', 10);
    return {
        // 0 is all the rows that are left
        rowspan: rowspan === 0 ? Infinity : rowspan > 0 ? rowspan : 1,
        colspan: colspan > 0 ? Math.min(colspan, 1000) : 1
    };
}

/**
 * The text on one line. A table's title can follow its number with no space in the markup, so one is
 * added there, and only at the start of the text.
 */
function collapse(text: string): string {
    return text.replace(/\s+/g, ' ').trim().replace(UNSPACED_TABLE_NUMBER, '$& ');
}

function withAnchor(url: string, anchor: string): string {
    const target = new URL(url);
    target.hash = anchor;
    return target.href;
}
