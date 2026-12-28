import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_PASSAGE_LENGTH, chunkPublication } from '../lib/chunk.ts';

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
