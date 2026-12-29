import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chunkPublication } from '../lib/chunk.ts';
import { parsePublication } from '../lib/parse-publication.ts';

const PAGE = 'https://example.com/publications/p999';
const fixture = readFileSync(new URL('fixtures/publication.html', import.meta.url), 'utf8');

const parse = (html = fixture) => parsePublication(html, '999', PAGE);

/** A page with this heading and body. */
const page = (heading, body = '<h2>Filing</h2><p>Text.</p>') =>
    `<html><body><main><h1>${heading}</h1>${body}</main></body></html>`;

const TITLE = 'Publication 999 (2025), A Made-up Publication';

const section = (heading) => parse().sections.find(({ headings }) => headings.at(-1) === heading);

test('the number, title and tax year come back with the sections', () => {
    const { number, title, taxYear, revision } = parse();
    assert.deepEqual({ number, title, taxYear }, { number: '999', title: 'A Made-up Publication', taxYear: 2025 });
    assert.equal(revision, undefined);
});

test('headings nest by their levels, without the page title', () => {
    assert.deepEqual(
        parse().sections.map(({ headings }) => headings),
        [
            [],
            ['Who Must File'],
            ['Who Must File', 'Dependents'],
            ['Who Must File', 'Dependents', 'Students'],
            ['Who Must File', 'Filing Limits'],
            ['How To Get Tax Help']
        ]
    );
});

test("a section links to its own heading's anchor, or else to the page", () => {
    assert.deepEqual(
        parse().sections.map(({ url }) => url),
        [
            PAGE,
            // Inside the heading
            `${PAGE}#en_US_2025_publink2`,
            // Just before the heading
            `${PAGE}#en_US_2025_publink3`,
            // None, so not the parent's either
            PAGE,
            // The heading's id
            `${PAGE}#filing-limits`,
            PAGE
        ]
    );
});

test('an anchor with text after it does not belong to the next heading', () => {
    const html = page(TITLE, '<a id="note"></a><p>Text.</p><h2>Filing</h2><p>More.</p>');
    assert.equal(parse(html).sections.at(-1).url, PAGE);
});

test('a paragraph is one line, with links and other inline elements in place', () => {
    assert.equal(section('Who Must File').text, 'You must file if your income is over the limit [1].');
    assert.equal(section('How To Get Tax Help').text, 'Ask a made-up preparer.');
});

test('a list is one item per line, with nested lists indented', () => {
    assert.equal(
        section('Dependents').text,
        [
            'A dependent may have to file if any of these apply.',
            '',
            '- Earned income was over the limit.',
            '- You owe other taxes, such as:',
            '  1. Household employment tax.',
            '  2. Self-employment tax.'
        ].join('\n')
    );
});

test('a table is one line per row, with cells separated', () => {
    assert.equal(
        section('Filing Limits').text,
        [
            'Table 1. Filing Limits',
            'If your status is | and you are | file if income is at least',
            'Single | under 65 | $1,000',
            'Single | 65 or older | $2,000'
        ].join('\n')
    );
});

test("a table's caption goes with its rows, and a table in a cell stays in the cell", () => {
    const inner = '<table><tr><td>B</td><td>C</td></tr></table>';
    const table = `<table><caption>Limits</caption><tr><td>A</td><td>${inner}</td></tr></table>`;
    assert.equal(parse(page(TITLE, `<h2>Filing</h2>${table}`)).sections[0].text, 'Limits\nA | B | C');
});

const filing = (body) => parse(page(TITLE, `<h2>Filing</h2>${body}`)).sections[0].text;

test('each passage of a split table starts with a title that is outside the table element', () => {
    const row = (i) => `<tr><td>Made-up item ${i}</td><td>${'No. '.repeat(20)}</td></tr>`;
    const table =
        '<table><thead><tr><th>Item</th><th>Answer</th></tr></thead>' +
        `<tbody>${Array.from({ length: 60 }, (_, i) => row(i)).join('')}</tbody></table>`;
    const title = '<p class="title"><strong>Table 2. Made-up Items</strong></p>';
    for (const body of [title + table, `${title}<div class="table-contents">${table}</div>`]) {
        const passages = chunkPublication(parse(page(TITLE, `<h2>Filing</h2><div class="table">${body}</div>`)));
        assert.ok(passages.length > 2);
        for (const { text } of passages) assert.ok(text.startsWith('Table 2. Made-up Items\nItem | Answer\n'), text);
    }
});

test("a table's number is kept apart from its title, in a heading and in a passage", () => {
    const title = (number) => `<span class="label">Table ${number}.</span><span>Made-up Limits</span>`;
    const body =
        `<h2>${title(8)}</h2>` +
        `<div class="table"><p class="title"><strong>${title(8)}</strong></p><table><tr><td>A</td></tr></table></div>` +
        `<table><caption>${title('10-3')}</caption><tr><td>B</td></tr></table>`;
    const publication = parse(page(TITLE, body));
    assert.deepEqual(publication.sections[0].headings, ['Table 8. Made-up Limits']);
    const [passage] = chunkPublication(publication);
    assert.equal(passage.text, 'Table 8. Made-up Limits\nA\n\nTable 10-3. Made-up Limits\nB');
});

test("a table's number is kept apart from a title that starts with a year", () => {
    assert.equal(filing('<p>Table 1.2025 Made-up Limits</p>'), 'Table 1. 2025 Made-up Limits');
});

test('no space is added inside a number or a word, or later in a text', () => {
    for (const text of ['Table 3.1 Made-up Limits', 'Table 8. Limits', 'Table 8.a', 'See Table 8.Limits', 'U.S.Made']) {
        assert.equal(filing(`<p>${text}</p>`), text);
    }
});

test('a title without a table, and a paragraph that is no such title, stay paragraphs', () => {
    const table = '<table><tr><td>A</td></tr></table>';
    assert.equal(filing('<div class="table"><p class="title">Alone</p></div><p>Text.</p>'), 'Alone\n\nText.');
    assert.equal(filing(`<div class="table"><p>Intro.</p>${table}</div>`), 'Intro.\n\nA');
    assert.equal(filing(`<p class="title">Elsewhere</p>${table}`), 'Elsewhere\n\nA');
});

test('a footnote marker is kept apart from the text before it, unlike an ordinal', () => {
    const body =
        '<p>Over $1,000<sup>1</sup>, or $2,000<sup><a href="#n2">[2]</a></sup> by the 1<sup>st</sup>.</p>' +
        '<table><tr><td>$3,000<sup>*</sup></td><td>$4,000<sup>3, 4</sup></td></tr></table>';
    assert.equal(filing(body), 'Over $1,000 [1], or $2,000 [2] by the 1st.\n\n$3,000 [*] | $4,000 [3, 4]');
});

test('a cell that spans rows or columns is repeated in each one it covers', () => {
    const table =
        '<table>' +
        '<tr><th rowspan="2">Status</th><th colspan="2">Income</th><th rowspan="2">Form</th></tr>' +
        '<tr><th>Earned</th><th>Unearned</th></tr>' +
        '<tr><td>Single</td><td rowspan="3">$1</td><td>$2</td><td rowspan="2">A</td></tr>' +
        '<tr><td>Joint</td><td>$3</td></tr>' +
        '<tr><td>Other</td><td colspan="2">None</td></tr>' +
        '</table>';
    assert.equal(
        filing(table),
        [
            'Status | Income | Income | Form',
            'Status | Earned | Unearned | Form',
            'Single | $1 | $2 | A',
            'Joint | $1 | $3 | A',
            'Other | $1 | None | None'
        ].join('\n')
    );
});

test('a cell across the whole table is written once, and a span ends with its row group', () => {
    const table =
        '<table>' +
        '<thead><tr><th rowspan="0">Age</th><th>Amount</th></tr><tr><th>Limit</th></tr></thead>' +
        '<tbody><tr><td colspan="2">Single</td></tr><tr><td>65</td><td>$1</td></tr></tbody>' +
        '</table>';
    assert.equal(filing(table), 'Age | Amount\nAge | Limit\nSingle\n65 | $1');
});

test('in the thead, a heading that spans columns is named once, with which columns they are', () => {
    const table =
        '<table><thead>' +
        '<tr><th colspan="2"></th><th colspan="2">Income</th><th rowspan="2" colspan="2">Form</th></tr>' +
        // Two cells that say the same are not one that spans both
        '<tr><th rowspan="2">Age</th><th>Status</th><th>Paid</th><th>Paid</th></tr>' +
        '<tr><th>Any</th><th colspan="2">Yearly</th><th>A</th><th>B</th></tr>' +
        '</thead><tbody><tr><td>65</td><td colspan="2">$1</td><td>$2</td><td>C</td><td>D</td></tr></tbody></table>';
    assert.equal(
        filing(table),
        [
            // An empty cell keeps every column it covers
            '|  | Income (columns 3–4) | Form (columns 5–6)',
            'Age | Status | Paid | Paid | Form (columns 5–6)',
            'Age | Any | Yearly (columns 3–4) | A | B',
            // A row below the thead has every cell in every column it covers
            '65 | $1 | $1 | $2 | C | D'
        ].join('\n')
    );
});

/** Each of a section's tables as its lines, split into the header lines and the rest. */
const tablesOf = ({ text, tables = [] }) =>
    tables.map(({ start, lines, headerLines }) => {
        const own = text.split('\n').slice(start, start + lines);
        return { header: own.slice(0, headerLines), rows: own.slice(headerLines) };
    });

test("a table's caption and thead rows are marked, wherever the table is", () => {
    const table = (name) =>
        `<table><caption>${name}</caption><thead><tr><th>Age</th><th>Amount</th></tr></thead>` +
        '<tbody><tr><td>65</td><td>$1</td></tr></tbody></table>';
    const body =
        `<h2>Filing</h2><p>Intro.</p>${table('One')}` +
        `<ul><li>First<br>item.</li><li><p>Second:</p>${table('Two')}</li></ul>`;
    assert.deepEqual(tablesOf(parse(page(TITLE, body)).sections[0]), [
        { header: ['One', 'Age | Amount'], rows: ['65 | $1'] },
        { header: ['  Two', '  Age | Amount'], rows: ['  65 | $1'] }
    ]);
});

test('without a thead only the caption is marked, and without either nothing is', () => {
    const rows = '<tr><th>Age</th></tr><tr><td>65</td></tr>';
    const [captioned] = parse(page(TITLE, `<h2>Filing</h2><table><caption>Ages</caption>${rows}</table>`)).sections;
    assert.deepEqual(tablesOf(captioned), [{ header: ['Ages'], rows: ['Age', '65'] }]);
    const [bare] = parse(page(TITLE, `<h2>Filing</h2><table>${rows}</table>`)).sections;
    assert.equal(bare.tables, undefined);
});

test("a split table's passage with a row marked [2] also holds footnote 2", () => {
    const row = (i) => `<tr><td>Made-up test ${i}${i === 1 ? '<sup>2</sup>' : ''}</td><td>${'No. '.repeat(20)}</td></tr>`;
    const rows = Array.from({ length: 40 }, (_, i) => row(i)).join('');
    const note = (n) => `<sup>${n}</sup> A made-up exception number ${n}.`;
    const inside = `<tr><td colspan="2">${note(1)}</td></tr><tr><td colspan="2">${note(2)}</td></tr>`;
    for (const table of [
        `<table>${rows}${inside}</table>`,
        `<table>${rows}</table><p>${note(1)}</p><p>${note(2)}</p>`,
        `<table>${rows}</table><ul><li>${note(1)}</li><li>${note(2)}</li></ul>`
    ]) {
        const passages = chunkPublication(parse(page(TITLE, `<h2>Filing</h2>${table}`)));
        assert.ok(passages.length > 1);
        const { text } = passages.find((passage) => passage.text.includes('Made-up test 1 [2]'));
        assert.match(text, /\[2\] A made-up exception number 2\./);
        assert.doesNotMatch(text, /exception number 1/);
    }
});

test('navigation, scripts, styles, header, footer and contents are dropped', () => {
    const text = parse()
        .sections.flatMap(({ headings, text }) => [...headings, text])
        .join('\n');
    assert.doesNotMatch(text, /Skip to|Site header|Site footer|Home|Pay|Table of Contents|dataLayer|track|hidden/);
});

/** A link as irs.gov writes them, in the contents and in the text. */
const link = (text, attributes = '') => `<a class="text-overflow xmlbc-link" href="#id1" ${attributes}>${text}</a>`;

/** A page laid out as on irs.gov: the contents in a column beside the publication. */
const withContents = (book) =>
    `<html><body><main><div class="row">
        <div class="col-md-4"><ul>
            <li>${link('Publication 999 - Introductory Material', 'data-toggle="collapse" role="button"')}
                <ul class="collapse show" id="id1"><li>${link('Reminders')}</li></ul></li>
            <li>${link('How To Get Tax Help', 'data-toggle="collapse" role="button"')}</li>
        </ul></div>
        <div class="col-md-8"><div class="book">
            <div class="titlepage">
                <h1>${TITLE}</h1>
                <p class="pubdate">For use in preparing <em>2025</em> Returns</p>
            </div>
            ${book}
        </div></div>
    </div></main></body></html>`;

test("a page's table of contents gives no section or passage", () => {
    const publication = parse(withContents('<h2>Reminders</h2><p>File on time.</p>'));
    assert.deepEqual(publication.sections, [{ headings: ['Reminders'], url: PAGE, text: 'File on time.' }]);
    assert.deepEqual(
        chunkPublication(publication).map(({ text }) => text),
        ['File on time.']
    );
});

test('text before the first heading is kept, as is a list of links in the text', () => {
    const book = `<p>Reprint freely.</p><h2>Reminders</h2><ul><li>${link('Filing late.')}</li></ul>`;
    assert.deepEqual(
        parse(withContents(book)).sections.map(({ headings, text }) => ({ headings, text })),
        [
            { headings: [], text: 'Reprint freely.' },
            { headings: ['Reminders'], text: '- Filing late.' }
        ]
    );
});

test('without a main element the body is read', () => {
    const html = `<body><header><h1>${TITLE}</h1></header><h2>Filing</h2><p>Text.</p><footer>Footer</footer></body>`;
    assert.deepEqual(parse(html).sections, [{ headings: ['Filing'], url: PAGE, text: 'Text.' }]);
});

test('a page without the title of this publication is an error', () => {
    for (const heading of ['Page Not Found', 'Publication 9990 (2025), Another', 'Publication 999 (2025)']) {
        assert.throws(() => parse(page(heading)), /No title found for Publication 999/, heading);
    }
});

test('a title with a revision date gives that, and no tax year', () => {
    const body = '<h2>Filing</h2><p>For use in preparing 2025 Returns</p>';
    const publication = parse(page('Publication 999 (12/2025), A Made-up Publication', body));
    assert.equal(publication.title, 'A Made-up Publication');
    assert.equal(publication.revision, '12/2025');
    assert.ok(!('taxYear' in publication));
    // The page's own heading is still no part of a section's headings
    assert.deepEqual(publication.sections.map(({ headings }) => headings), [['Filing']]);

    const [passage] = chunkPublication(publication);
    assert.equal(passage.id, 'p999-rev2025-12-0');
    assert.equal(passage.revision, '12/2025');
    assert.ok(!('taxYear' in passage));
});

test('a title with neither a tax year nor a revision date is an error, whatever years the text names', () => {
    const body = '<h2>Filing</h2><p>For use in preparing 2025 Returns</p>';
    for (const date of ['', ' (Rev. December 2024)', ' (13/2024)']) {
        const heading = `Publication 999${date}, A Made-up Publication`;
        assert.throws(
            () => parse(page(heading, body)),
            /No tax year or revision date found for Publication 999/,
            heading
        );
    }
});

test('a page with no sections is an error', () => {
    for (const body of ['', '<p>Text with no heading.</p>', '<h2>A heading with no text</h2>']) {
        assert.throws(() => parse(page(TITLE, body)), /No sections found for Publication 999/, body);
    }
});
