import { load, type CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import type { Publication, Section } from './chunk.ts';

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
    '.toc'
].join(', ');

/** Elements that end the paragraph before them and their own. Lists and tables are read separately. */
const BLOCKS = new Set(
    'address article aside blockquote body caption dd details dialog div dl dt fieldset figcaption figure hr li main p pre section summary'.split(' ')
);

type Heading = { level: number; text: string; anchor?: string };
/** A paragraph, list or table as text, or a heading. */
type Block = string | Heading;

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
    const year = names.find((match) => /^\d{4}$/.test(match?.[1] ?? ''))?.[1];
    if (!year) throw new Error(`No tax year found for Publication ${number} at ${url}`);

    $(DROPPED).remove();
    const main = $('main, [role="main"]').first();

    const sections: Section[] = [];
    const open: Heading[] = [];
    let paragraphs: string[] = [];
    const endSection = () => {
        if (!paragraphs.length) return;
        const anchor = open.at(-1)?.anchor;
        sections.push({
            headings: open.map((heading) => heading.text),
            url: anchor ? withAnchor(url, anchor) : url,
            text: paragraphs.join('\n\n')
        });
        paragraphs = [];
    };
    for (const block of readBlocks($, (main.length ? main : $('body')).toArray())) {
        if (typeof block === 'string') {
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

    return { number, title, taxYear: Number(year), sections };
}

/** The nodes' paragraphs, lists, tables and headings, in document order. */
function readBlocks($: CheerioAPI, nodes: AnyNode[]): Block[] {
    const blocks: Block[] = [];
    let inline = '';
    // An empty <a id> or <a name> with no text after it yet, which belongs to a heading that follows
    let anchor: string | undefined;

    const endParagraph = () => {
        const text = collapse(inline);
        if (text) blocks.push(text);
        inline = '';
    };
    const add = (block: Block) => {
        endParagraph();
        if (typeof block !== 'string' || block) {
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

/** All of an element's text on one line. */
function flatten($: CheerioAPI, element: Element): string {
    return collapse(readBlocks($, element.children).map(blockText).join(' '));
}

/** One line per item, with what an item holds after its first line indented. */
function listText($: CheerioAPI, list: Element): string {
    let next = Number(list.attribs.start ?? 1);
    return list.children
        .flatMap((child) => {
            if (!('attribs' in child)) return [];
            const isItem = child.name === 'li';
            const text = readBlocks($, isItem ? child.children : [child]).map(blockText).join('\n');
            if (!text) return [];
            const marker = !isItem ? '  ' : list.name === 'ol' ? `${next++}. ` : '- ';
            return [marker + text.replaceAll('\n', '\n  ')];
        })
        .join('\n');
}

/** The caption, then one line per row, with cells separated by " | ". */
function tableText($: CheerioAPI, table: Element): string {
    const caption = $(table).children('caption').toArray().map((element) => flatten($, element));
    const rows = $(table)
        .find('tr')
        // Not the rows of a table inside a cell: those are part of the cell's text
        .filter((_, row) => $(row).closest('table')[0] === table)
        .toArray()
        .map((row) => $(row).children('th, td').toArray().map((cell) => flatten($, cell)))
        .filter((cells) => cells.some(Boolean))
        .map((cells) => cells.join(' | ').trim());
    return [...caption, ...rows].filter(Boolean).join('\n');
}

function blockText(block: Block): string {
    return typeof block === 'string' ? block : block.text;
}

function collapse(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

function withAnchor(url: string, anchor: string): string {
    const target = new URL(url);
    target.hash = anchor;
    return target.href;
}
