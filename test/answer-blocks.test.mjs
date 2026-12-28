import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerBlocks } from '../lib/answer-blocks.ts';

const part = (text, citations = [], space = '') => ({ text, space, citations });
const said = (text) => ({ text, marked: false, citations: [] });
const cited = (text, ...citations) => ({ text, marked: true, citations });

test('paragraphs, a heading and its list are told apart', () => {
    const blocks = answerBlocks([
        part('It is', [], ' '),
        part('$15,750', [1]),
        part('.\n\nExceptions:\n\n- Blind: you get', [], ' '),
        part('$17,750', [2], '\n'),
        part('- You itemize')
    ]);
    assert.deepEqual(blocks, [
        { kind: 'paragraph', inlines: [said('It is'), said(' '), cited('$15,750', 1), said('.')] },
        { kind: 'heading', text: 'Exceptions' },
        {
            kind: 'list',
            start: null,
            items: [
                { label: 'Blind', inlines: [said(' you get'), said(' '), cited('$17,750', 2)] },
                { label: null, inlines: [said('You itemize')] }
            ]
        }
    ]);
});

test('a list marker split over two parts is removed', () => {
    const [list] = answerBlocks([part('-', [], ' '), part('Under 19', [3])]);
    assert.deepEqual(list.items, [{ label: null, inlines: [cited('Under 19', 3)] }]);
});

test('numbered lines make a list of their own, which goes on from its number after a break', () => {
    const blocks = answerBlocks([part('1. Married?\n2. Children?\n- Other\n3. Income?')]);
    assert.deepEqual(
        blocks.map(({ kind, start, items }) => [kind, start, items.length]),
        [
            ['list', 1, 2],
            ['list', null, 1],
            ['list', 3, 1]
        ]
    );
});

test('a line with a citation, or with no list after it, is never a heading', () => {
    const blocks = answerBlocks([part('Both must be true:', [1], '\n'), part('- One\n\nNote this:\nmore text')]);
    assert.deepEqual(
        blocks.map(({ kind }) => kind),
        ['paragraph', 'list', 'paragraph', 'paragraph']
    );
});

test('a cited part over several lines is marked on each, with its numbers after the last', () => {
    const [list] = answerBlocks([part('- One\n- Two', [1, 2])]);
    assert.deepEqual(
        list.items.map(({ inlines }) => inlines),
        [[cited('One')], [cited('Two', 1, 2)]]
    );
});

test('an amount or a decimal at the start of a line is not a list marker', () => {
    const blocks = answerBlocks([part('7.5% of your AGI\n-5 degrees')]);
    assert.deepEqual(
        blocks.map(({ kind }) => kind),
        ['paragraph', 'paragraph']
    );
});

test('text is kept as it is, HTML included', () => {
    assert.deepEqual(answerBlocks([part('<b>no</b>')]), [{ kind: 'paragraph', inlines: [said('<b>no</b>')] }]);
});
