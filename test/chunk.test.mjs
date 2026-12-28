import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_FOOTNOTES_LENGTH, MAX_PASSAGE_LENGTH, chunkPublication } from '../lib/chunk.ts';

const section = (text, heading = 'Filing') => ({
    headings: ['Made-up chapter', heading],
    url: `https://example.com/p999#${heading.toLowerCase()}`,
    text
});

const publication = (...sections) => ({ number: '999', title: 'A made-up publication', taxYear: 2025, sections });

const texts = (...sections) => chunkPublication(publication(...sections)).map((passage) => passage.text);

/** A sentence of exactly `length` characters, made of short words. */
const sentence = (length, word = 'tax') => `W${`${word} `.repeat(length)}`.slice(0, length - 2) + 'x.';

const words = (parts) => parts.join(' ').split(/\s+/).filter(Boolean);

test('a short section is one passage that keeps where it came from', () => {
    assert.deepEqual(chunkPublication(publication(section('You may need to file.'))), [
        {
            id: 'p999-2025-0',
            publication: '999',
            title: 'A made-up publication',
            taxYear: 2025,
            headings: ['Made-up chapter', 'Filing'],
            url: 'https://example.com/p999#filing',
            position: 0,
            text: 'You may need to file.'
        }
    ]);
});

test('whole paragraphs are packed together up to the limit', () => {
    const half = sentence((MAX_PASSAGE_LENGTH - 2) / 2);
    assert.deepEqual(texts(section(`${half}\n\n${half}\n \n\nThe last one.`)), [`${half}\n\n${half}`, 'The last one.']);
});

test('a paragraph that would go over the limit starts the next passage', () => {
    const first = sentence(1200);
    const second = sentence(1200, 'form');
    assert.deepEqual(texts(section(`${first}\n\n${second}`)), [first, second]);
});

test('a long paragraph is split at sentence ends', () => {
    const sentences = [sentence(900), sentence(900, 'form'), sentence(900, 'dependent')];
    assert.deepEqual(texts(section(sentences.join(' '))), [`${sentences[0]} ${sentences[1]}`, sentences[2]]);
});

test('a period before a lowercase word does not end a sentence', () => {
    const first = sentence(1500);
    const second = `Some income, e.g.  ${'interest '.repeat(80)}counts.`;
    assert.deepEqual(texts(section(`${first} ${second}`)), [first, second]);
});

test('a long sentence is split at spaces', () => {
    const long = sentence(MAX_PASSAGE_LENGTH * 2, 'dependent');
    const parts = texts(section(long));
    assert.ok(parts.length > 1);
    assert.ok(parts.every((part) => part.length <= MAX_PASSAGE_LENGTH));
    assert.deepEqual(words(parts), words([long]));
});

test('only a word over the limit is split mid-word', () => {
    const word = 'a'.repeat(MAX_PASSAGE_LENGTH * 2 + 10);
    assert.deepEqual(texts(section(`Before ${word} after.`)), [
        'Before',
        'a'.repeat(MAX_PASSAGE_LENGTH),
        'a'.repeat(MAX_PASSAGE_LENGTH),
        `${'a'.repeat(10)} after.`
    ]);
});

/** Checks that the lines were split only between one another, into passages within the limit. */
function assertSplitBetweenLines(lines) {
    const parts = texts(section(lines.join('\n')));
    assert.ok(parts.length > 1);
    assert.ok(parts.every((part) => part.length <= MAX_PASSAGE_LENGTH));
    assert.deepEqual(parts.flatMap((part) => part.split('\n')), lines);
}

test('a long table is split between rows, each still on its own line', () => {
    const rows = Array.from({ length: 150 }, (_, i) => `Made-up status ${i} | Under 65 | $${1000 + i}`);
    assertSplitBetweenLines(['Table 1. Made-up amounts', 'Filing status | Age | Amount', ...rows]);
});

test('a long list is split between items, each still on its own line and indented as before', () => {
    const items = Array.from({ length: 60 }, (_, i) => [
        `- Made-up item ${i}. It has a second sentence.`,
        `  - A nested item of ${i}`
    ]);
    assertSplitBetweenLines(items.flat());
});

test('only a line over the limit is cut, and the lines around it stay apart', () => {
    const sentences = [sentence(1200), sentence(1200, 'form')];
    assert.deepEqual(texts(section(`Intro.\n\n- First\n- ${sentences.join(' ')}\n- Last`)), [
        `Intro.\n\n- First\n- ${sentences[0]}`,
        `${sentences[1]}\n- Last`
    ]);
});

const HEADER = ['Table 1. Made-up amounts', 'Filing status | Age | Amount'];
const ROWS = Array.from({ length: 150 }, (_, i) => `Made-up status ${i} | Under 65 | $${1000 + i}`);

/** A section holding the intro, if any, and a table whose first `headerLines` lines are its header. */
const tableSection = (headerLines, lines, intro = '') => ({
    ...section([intro, lines.join('\n')].filter(Boolean).join('\n\n')),
    tables: [{ start: intro ? intro.split('\n').length + 1 : 0, lines: lines.length, headerLines }]
});

test('each passage of a split table starts with its caption and header rows', () => {
    const parts = texts(tableSection(2, [...HEADER, ...ROWS]));
    assert.ok(parts.length > 2);
    assert.ok(parts.every((part) => part.length <= MAX_PASSAGE_LENGTH));
    assert.ok(parts.every((part) => part.startsWith(`${HEADER.join('\n')}\nMade-up status`)));
    assert.deepEqual(parts.flatMap((part) => part.split('\n').slice(HEADER.length)), ROWS);
});

test('a table without header rows has no row repeated', () => {
    assertSplitBetweenLines(ROWS);
});

test('only the rows of a table get its header, not the lines after it', () => {
    const intro = sentence(100);
    const after = Array.from({ length: 80 }, (_, i) => `- Made-up item ${i} after the table`);
    const input = tableSection(2, [...HEADER, ...ROWS.slice(0, 60)], intro);
    const parts = texts({ ...input, text: `${input.text}\n\n${after.join('\n')}` });
    assert.ok(parts[0].startsWith(`${intro}\n\n${HEADER.join('\n')}\n`));
    assert.ok(parts[1].startsWith(`${HEADER.join('\n')}\n`));
    assert.ok(parts.length > 2);
    assert.ok(parts.slice(2).every((part) => !part.includes(HEADER[1])));
});

test("a table's header is not left at the end of a passage without a row", () => {
    const intro = sentence(MAX_PASSAGE_LENGTH - HEADER.join('\n').length - 10);
    const parts = texts(tableSection(2, [...HEADER, ...ROWS], intro));
    assert.equal(parts[0], intro);
    assert.ok(parts[1].startsWith(`${HEADER.join('\n')}\n${ROWS[0]}\n`));
});

test('a row too long to go under the header is cut, each part under the header', () => {
    const rows = [sentence(1990), sentence(3000, 'form'), 'a'.repeat(2500)];
    const parts = texts(tableSection(2, [...HEADER, ...rows]));
    assert.ok(parts.every((part) => part.length <= MAX_PASSAGE_LENGTH));
    assert.ok(parts.every((part) => part.startsWith(`${HEADER.join('\n')}\n`)));
    const bodies = parts.map((part) => part.slice(HEADER.join('\n').length + 1));
    assert.equal(words(bodies).join(''), words(rows).join(''));
});

test('a header over half the limit is not repeated', () => {
    const header = sentence(MAX_PASSAGE_LENGTH / 2 + 1, 'head');
    const parts = texts(tableSection(1, [header, ...ROWS]));
    assert.ok(parts.every((part) => part.length <= MAX_PASSAGE_LENGTH));
    assert.deepEqual(parts.flatMap((part) => part.split('\n')), [header, ...ROWS]);
});

test("a note does not count toward a header's half, but the two must leave room for the rows", () => {
    const note = `(Made-up note.) ${sentence(MAX_PASSAGE_LENGTH / 2 - 100, 'note')}`;
    const passagesOf = (names) => {
        const lines = [note, names, ...ROWS];
        const tables = [{ start: 0, lines: lines.length, headerLines: 2, noteLines: 1 }];
        const parts = texts({ ...section(lines.join('\n')), tables });
        assert.ok(parts.length > 2);
        assert.ok(parts.every((part) => part.length <= MAX_PASSAGE_LENGTH && part.startsWith(`${note}\n`)));
        return parts;
    };
    const fits = sentence(500, 'head');
    assert.ok(passagesOf(fits).every((part) => part.startsWith(`${note}\n${fits}\n`)));
    // Under half of a passage by itself, but too long with the note
    const over = sentence(800, 'head');
    assert.equal(holding(passagesOf(over), over).length, 1);
});

const MARKED_ROWS =ROWS.map((row, i) => (i === 3 ? `${row} [2]` : i === 70 ? `${row} [3, 4]` : row));
const NOTES = [1, 2, 3, 4].map((n) => `[${n}] Made-up exception number ${n}.`);

/** The passages that hold the line. */
const holding = (parts, line) => parts.filter((part) => part.split('\n').includes(line));

/** Checks that each marked row is in a passage with its footnotes and no others, once each. */
function assertFootnotesWithRows(parts) {
    assert.ok(parts.every((part) => part.length <= MAX_PASSAGE_LENGTH));
    for (const [row, own] of [[MARKED_ROWS[3], [NOTES[1]]], [MARKED_ROWS[70], [NOTES[2], NOTES[3]]]]) {
        const [part, ...others] = holding(parts, row);
        assert.equal(others.length, 0);
        assert.deepEqual(part.split('\n').filter((line) => NOTES.includes(line)), own);
    }
}

test("a passage of a split table also holds the footnotes, among its rows, that the passage's rows refer to", () => {
    const parts = texts(tableSection(2, [...HEADER, ...MARKED_ROWS, ...NOTES]));
    assert.ok(parts.length > 2);
    assertFootnotesWithRows(parts);
    assert.ok(parts.every((part) => part.startsWith(`${HEADER.join('\n')}\n`)));
    // No line is lost
    assert.ok([...MARKED_ROWS, ...NOTES].every((line) => holding(parts, line).length > 0));
});

test('footnotes in the paragraphs after a table go with its rows too', () => {
    const input = tableSection(2, [...HEADER, ...MARKED_ROWS]);
    const parts = texts({ ...input, text: `${input.text}\n\n${NOTES.join('\n\n')}\n\nThe text goes on.` });
    assertFootnotesWithRows(parts);
    assert.ok(parts.at(-1).endsWith('The text goes on.'));
});

test('a table that fits in a passage, but not with the text before it, takes its footnote along', () => {
    const intro = sentence(1500);
    const input = tableSection(2, [...HEADER, ...MARKED_ROWS.slice(0, 10)], intro);
    const note = `[2] ${sentence(400, 'note')}`;
    const parts = texts({ ...input, text: `${input.text}\n\n${note}` });
    assert.ok(parts.every((part) => part.length <= MAX_PASSAGE_LENGTH));
    assert.equal(holding(parts, MARKED_ROWS[3]).length, 1);
    assert.ok(holding(parts, MARKED_ROWS[3])[0].includes(note));
});

test("a footnote after other text following a table is not taken for the table's", () => {
    const input = tableSection(2, [...HEADER, ...MARKED_ROWS]);
    const parts = texts({ ...input, text: `${input.text}\n\nAnother subject.\n\n${NOTES[1]}` });
    assert.equal(holding(parts, NOTES[1]).length, 1);
    assert.ok(!holding(parts, MARKED_ROWS[3])[0].includes(NOTES[1]));
});

test('one line that holds several footnotes goes with a row that refers to any of them', () => {
    const notes = '[1] A made-up first note. [2] A made-up second note.';
    const parts = texts(tableSection(2, [...HEADER, ...MARKED_ROWS, notes]));
    assert.ok(holding(parts, MARKED_ROWS[3])[0].endsWith(`\n${notes}`));
});

test('a footnote that the header refers to goes with every passage of the table', () => {
    const header = [HEADER[0], `${HEADER[1]} [1]`];
    const parts = texts(tableSection(2, [...header, ...ROWS, NOTES[0]]));
    assert.ok(parts.length > 2);
    assert.ok(parts.every((part) => part.length <= MAX_PASSAGE_LENGTH));
    assert.ok(parts.every((part) => holding([part], NOTES[0]).length === 1));
});

test('a footnote too long to repeat stays only where it is, and shorter ones are still repeated', () => {
    const long = `[2] ${sentence(MAX_FOOTNOTES_LENGTH, 'note')}`;
    const rows = ROWS.map((row, i) => (i === 3 ? `${row} [2, 3]` : row));
    const parts = texts(tableSection(2, [...HEADER, ...rows, long, NOTES[2]]));
    assert.ok(parts.every((part) => part.length <= MAX_PASSAGE_LENGTH));
    assert.equal(holding(parts, long).length, 1);
    assert.ok(!holding(parts, rows[3])[0].includes(long));
    assert.ok(holding(parts, rows[3])[0].includes(NOTES[2]));
});

test('rows that refer to different long footnotes are split so that the footnotes keep to their limit', () => {
    const notes = [1, 2, 3, 4, 5].map((n) => `[${n}] ${sentence(390, `note${n}`)}`);
    const rows = Array.from({ length: 60 }, (_, i) => `Made-up status ${i} [${(i % 5) + 1}] | Under 65 | $1`);
    const parts = texts(tableSection(2, [...HEADER, ...rows, ...notes]));
    assert.ok(parts.every((part) => part.length <= MAX_PASSAGE_LENGTH));
    rows.forEach((row, i) => {
        const [part] = holding(parts, row);
        assert.equal(holding([part], notes[i % 5]).length, 1);
    });
    // The footnotes themselves follow the last row, so only the passages of rows before it count
    const earlier = parts.filter((part) => !part.includes(rows.at(-1)) && rows.some((row) => holding([part], row).length));
    assert.ok(earlier.length > 2);
    for (const part of earlier) {
        const held = notes.filter((note) => holding([part], note).length);
        assert.ok(held.join('\n').length < MAX_FOOTNOTES_LENGTH);
    }
});

test('a long row is cut to leave room for its header and footnote, which go with each part', () => {
    const note = `[2] ${sentence(700, 'note')}`;
    const parts = texts(tableSection(2, [...HEADER, `${sentence(2500, 'form')} [2]`, note]));
    assert.ok(parts.every((part) => part.length <= MAX_PASSAGE_LENGTH));
    assert.ok(parts.every((part) => part.startsWith(`${HEADER.join('\n')}\n`) && part.includes(note)));
});

test('a marker in a lookup note that is repeated by itself leaves the note whole', () => {
    const note = `(Made-up note [2].) ${sentence(1200, 'note')}`;
    const lines = [note, ...ROWS.slice(0, 40), `[2] ${sentence(900, 'why')}`];
    const tables = [{ start: 0, lines: lines.length, headerLines: 1, noteLines: 1 }];
    const parts = texts({ ...section(lines.join('\n')), tables });
    assert.ok(parts.every((part) => part.length <= MAX_PASSAGE_LENGTH));
    assert.ok(parts.every((part) => part.startsWith(`${note}\n`)));
});

test('sections with no text are skipped', () => {
    const passages = chunkPublication(publication(section(''), section(' \n\n \n', 'Blank'), section('Text.', 'Full')));
    assert.deepEqual(passages.map(({ id, headings }) => [id, headings[1]]), [['p999-2025-0', 'Full']]);
});

test('two sections that would fit in one passage stay apart', () => {
    const passages = chunkPublication(publication(section('First.', 'One'), section('Second.', 'Two')));
    assert.deepEqual(
        passages.map(({ position, url, text }) => [position, url, text]),
        [
            [0, 'https://example.com/p999#one', 'First.'],
            [1, 'https://example.com/p999#two', 'Second.']
        ]
    );
});

test('no passage is over the limit, no words are lost and ids do not change', () => {
    const input = publication(
        section([sentence(300), sentence(1999), sentence(2000), sentence(2001)].join('\n\n'), 'One'),
        section(Array.from({ length: 40 }, (_, i) => sentence(50 + i * 7)).join(' '), 'Two'),
        section(`${sentence(5000)}\n\nShort.\n\n${sentence(1500)} ${sentence(4500)}`, 'Three')
    );
    const passages = chunkPublication(input);

    assert.ok(passages.every(({ text }) => text.length > 0 && text.length <= MAX_PASSAGE_LENGTH));
    assert.deepEqual(words(passages.map(({ text }) => text)), words(input.sections.map(({ text }) => text)));
    assert.deepEqual(passages.map(({ position }) => position), passages.map((_, i) => i));
    assert.equal(new Set(passages.map(({ id }) => id)).size, passages.length);
    assert.deepEqual(chunkPublication(input), passages);
});
