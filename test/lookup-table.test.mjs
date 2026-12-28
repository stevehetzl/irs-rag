import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_PASSAGE_LENGTH, chunkPublication } from '../lib/chunk.ts';
import { MIN_LOOKUP_ROWS, readLookup } from '../lib/lookup-table.ts';
import { parsePublication } from '../lib/parse-publication.ts';

const PAGE = 'https://example.com/publications/p999';
const NOTE = '(Note added when this publication was loaded';

const amount = (value) => value.toLocaleString('en-US');

/**
 * Made-up rows of ranges from `first`: the two ends, then a credit for none and for one child. The
 * largest credits are 40 and `plateau`, and neither is in the first or the last row.
 */
const ranges = (count, first = 0, plateau = 9999) =>
    Array.from({ length: count }, (_, i) => {
        const low = first + i * 50;
        const middle = i === Math.floor(count / 2);
        return [amount(low), amount(low + 50), middle ? '40' : '1', amount(middle ? plateau : i)];
    });

/** The made-up header rows, each cell repeated in the columns it covers. */
const header = (about = 'Single and you have') => [
    ['If the amount is', 'If the amount is', about, about],
    ['At least', 'But less than', 'No child', 'One child']
];

const htmlRows = (rows) => rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('');
const table = (rows, head = header()) => `<table><thead>${htmlRows(head)}</thead><tbody>${htmlRows(rows)}</tbody></table>`;
const parse = (body) =>
    parsePublication(`<main><h1>Publication 999 (2025), A Made-up Publication</h1>${body}</main>`, '999', PAGE);
const passagesWithRows = (publication) =>
    chunkPublication(publication).filter(({ text }) => /^\s*[\d,]+ \| [\d,]+ \|/m.test(text));

test('every passage of a lookup table says the largest amount in each column, once', () => {
    const publication = parse(`<h2>Credit Table</h2><p>Find your credit.</p>${table(ranges(300, 0, 8231))}`);
    const passages = passagesWithRows(publication);

    assert.equal(publication.lookupNotes.length, 1);
    const [note] = publication.lookupNotes;
    assert.ok(note.startsWith(NOTE));
    assert.match(note, /amounts of at least 0 and less than 15,000\./);
    assert.match(note, /columns in this order \(Single and you have\),.*: No child: 40; One child: 8,231\.\)$/);
    assert.ok(passages.length > 2);
    for (const { text } of passages) {
        assert.equal(text.split(note).length, 2);
        assert.ok(text.length <= MAX_PASSAGE_LENGTH);
    }
    // No row is lost or repeated
    assert.equal(passages.flatMap(({ text }) => text.match(/^[\d,]+ \| [\d,]+ \|/gm)).length, 300);
});

test("parts of one table are noted as a whole, and another table's columns are its own", () => {
    const publication = parse(
        `<h2>Credit Table</h2>${table(ranges(20, 0, 500))}` +
            `<h2>Credit Table, continued</h2>${table(ranges(20, 1000, 700))}` +
            `<h2>Other Table</h2>${table(ranges(20, 0, 30), header('Joint and you have'))}`
    );
    const [first, second] = publication.lookupNotes;

    assert.equal(publication.lookupNotes.length, 2);
    assert.match(first, /at least 0 and less than 2,000\..*\(Single and you have\).*No child: 40; One child: 700\./);
    assert.match(second, /\(Joint and you have\).*No child: 40; One child: 30\./);
    assert.deepEqual(
        publication.sections.map(({ text }) => text.split('\n')[0]),
        [first, first, second]
    );
});

test('columns under the same headings are listed together, after what all of them share', () => {
    const head = [
        ['If the amount is', 'If the amount is', 'And you are', 'And you are', 'And you are', 'And you are'],
        ['If the amount is', 'If the amount is', 'Single', 'Single', 'Joint', 'Joint'],
        ['At least', 'But less than', '0', '1', '0', '1']
    ];
    const rows = ranges(MIN_LOOKUP_ROWS).map(([low, high, a, b]) => [low, high, a, b, '2', '3']);
    const [note] = parse(`<h2>Credit Table</h2>${table(rows, head)}`).lookupNotes;
    assert.match(note, /\(And you are\),.*: Single \[0: 40; 1: 9,999\], Joint \[0: 2; 1: 3\]\.\)$/);
});

test('a header too long to repeat leaves the note to go with every row', () => {
    const long = `Single ${'and a made-up condition '.repeat(20)}applies`;
    const publication = parse(
        `<h2>Credit Table</h2><p>${'Find your credit. '.repeat(60)}</p>${table(ranges(300), header(long))}`
    );
    const [note] = publication.lookupNotes;
    const passages = passagesWithRows(publication);

    assert.ok(passages.length > 2);
    // Too long to go with the note, so the later passages have no column headers
    assert.ok(passages.slice(1).every(({ text }) => !text.includes('At least |')));
    assert.ok(passages.every(({ text }) => text.includes(note) && text.length <= MAX_PASSAGE_LENGTH));
    // The note is not left behind in a passage without any of the table
    assert.ok(chunkPublication(publication).every(({ text }) => !text.endsWith(note)));
});

test('a note longer than a repeated header may be still goes with every row', () => {
    const long = `Single ${'and a made-up condition '.repeat(40)}applies`;
    const publication = parse(`<h2>Credit Table</h2>${table(ranges(300), header(long))}`);
    const [note] = publication.lookupNotes;
    const passages = passagesWithRows(publication);

    assert.ok(note.length > MAX_PASSAGE_LENGTH / 2);
    assert.ok(passages.length > 2);
    assert.ok(passages.every(({ text }) => text.includes(note) && text.length <= MAX_PASSAGE_LENGTH));
});

test('a note too long to leave room for the rows is an error, not left out', () => {
    const long = `Single ${'and a made-up condition '.repeat(60)}applies`;
    const publication = parse(`<h2>Credit Table</h2>${table(ranges(300), header(long))}`);

    assert.throws(() => chunkPublication(publication), /note is too long to go with its rows/);
});

test('each passage of a table with long spanned headings holds its column names', () => {
    const single = `Single ${'and a made-up condition '.repeat(18)}applies`;
    const cell = (text, columns = 1) => `<th colspan="${columns}">${text}</th>`;
    const head = [
        [cell('', 2), cell('And your status is', 4)],
        [cell('If the amount is', 2), cell(single, 2), cell('Joint', 2)],
        [cell(''), cell(''), cell('0'), cell('1'), cell('0'), cell('1')],
        [cell('At least'), cell('But less than'), cell('Your credit is', 2), cell('Your credit is', 2)]
    ];
    const rows = ranges(300).map((row) => [...row, '2', '3']);
    const publication = parse(
        `<h2>Credit Table</h2><table><thead>${head.map((row) => `<tr>${row.join('')}</tr>`).join('')}</thead>` +
            `<tbody>${htmlRows(rows)}</tbody></table>`
    );
    const [note] = publication.lookupNotes;
    const names = [
        '|  | And your status is (columns 3–6)',
        `If the amount is (columns 1–2) | ${single} (columns 3–4) | Joint (columns 5–6)`,
        '|  | 0 | 1 | 0 | 1',
        'At least | But less than | Your credit is (columns 3–4) | Your credit is (columns 5–6)'
    ].join('\n');
    const passages = passagesWithRows(publication);

    // Written in every column, or counted with the note, the header rows would take over half a passage
    assert.ok(single.length * 2 + 'And your status is | Your credit is | '.length * 4 > MAX_PASSAGE_LENGTH / 2);
    assert.ok(note.length + names.length > MAX_PASSAGE_LENGTH / 2);
    assert.ok(passages.length > 2);
    for (const { text } of passages) {
        assert.ok(text.includes(`${note}\n${names}\n`));
        assert.ok(text.length <= MAX_PASSAGE_LENGTH);
    }
    assert.equal(passages.flatMap(({ text }) => text.match(/^[\d,]+ \| [\d,]+ \|/gm)).length, 300);
});

test('a lookup table in a list, without a thead, still gets its note', () => {
    const rows = [...header(), ...ranges(MIN_LOOKUP_ROWS)];
    const publication = parse(`<h2>Filing</h2><ul><li>Look it up:<table>${htmlRows(rows)}</table></li></ul>`);
    const lines = publication.sections[0].text.split('\n');

    assert.equal(lines[1], `  ${publication.lookupNotes[0]}`);
    assert.deepEqual(publication.sections[0].tables, [
        { start: 1, lines: MIN_LOOKUP_ROWS + 3, headerLines: 1, noteLines: 1 }
    ]);
});

test('a row with a footnote in place of an amount is still counted', () => {
    const rows = ranges(MIN_LOOKUP_ROWS);
    rows.at(-1)[2] = '* *If the amount is at least $450 but less than $460, your credit is $2.';
    const lookup = readLookup([...header(), ...rows]);
    assert.equal(lookup.to.text, '500');
    assert.deepEqual(lookup.columns.map(({ largest }) => largest.text), ['40', '9,999']);
});

test('other tables are not lookup tables', () => {
    const rows = ranges(MIN_LOOKUP_ROWS);
    const others = {
        'too few rows': [...header(), ...rows.slice(1)],
        'no header': rows,
        'ranges out of order': [...header(), ...rows.toReversed()],
        'words among the amounts': [...header(), ...rows.map(([low, high, a]) => [low, high, a, 'None'])],
        'only two columns': [...header(), ...rows].map((row) => row.slice(0, 2)),
        'a column with no name': [...header().map((row) => row.slice(0, 3)), ...rows]
    };
    for (const [name, table] of Object.entries(others)) assert.equal(readLookup(table), undefined, name);

    const publication = parse(`<h2>Filing</h2>${table(rows.slice(1))}`);
    assert.equal(publication.lookupNotes, undefined);
    assert.doesNotMatch(publication.sections[0].text, /Note added/);
});
