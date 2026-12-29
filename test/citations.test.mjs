import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateLabel, irsUrl, numberCitations } from '../lib/citations.ts';

const source = (id) => ({ id, publication: '999', title: 'A made-up publication' });
const part = (text, ...passageIds) => ({ text, passageIds });

test('a revision date is never labeled as a tax year', () => {
    assert.equal(dateLabel({ taxYear: 2025 }), 'Tax year 2025');
    assert.equal(dateLabel({ revision: '12/2025' }), 'Revised 12/2025');
});

test('sources are numbered in the order the answer first cites them', () => {
    const { parts, sources } = numberCitations(
        [part('One.', 'b'), part(' Two.', 'a'), part(' Three.')],
        [source('a'), source('b')]
    );
    assert.deepEqual(parts.map(({ citations }) => citations), [[1], [2], []]);
    assert.deepEqual(sources, [
        { ...source('b'), number: 1 },
        { ...source('a'), number: 2 }
    ]);
});

test('a source cited twice keeps one number', () => {
    const { parts, sources } = numberCitations(
        [part('One.', 'a'), part('Two.', 'b'), part('Three.', 'b', 'a', 'a')],
        [source('a'), source('b')]
    );
    assert.deepEqual(parts.map(({ citations }) => citations), [[1], [2], [1, 2]]);
    assert.deepEqual(sources.map(({ id, number }) => [id, number]), [['a', 1], ['b', 2]]);
});

test('only a source that is there and cited gets a number', () => {
    const { parts, sources } = numberCitations([part('One.', 'missing', 'b')], [source('a'), source('b')]);
    assert.deepEqual(parts[0].citations, [1]);
    assert.deepEqual(sources.map(({ id }) => id), ['b']);
});

test("a part's trailing whitespace is set apart, so that a citation comes before it", () => {
    const { parts } = numberCitations([part('- One.\n\n', 'a'), part('  Two. ')], [source('a')]);
    assert.deepEqual(parts, [
        { text: '- One.', space: '\n\n', citations: [1] },
        { text: '  Two.', space: ' ', citations: [] }
    ]);
});

test('only an https://www.irs.gov/ address is linked to', () => {
    const good = 'https://www.irs.gov/publications/p501#en_US_2025_publink1';
    assert.equal(irsUrl(good), good);
    const bad = [
        'http://www.irs.gov/publications/p501',
        'https://irs.gov/publications/p501',
        'https://www.irs.gov.example.com/p501',
        'https://example.com/https://www.irs.gov/',
        'https://www.irs.gov@example.com/',
        'https://someone@www.irs.gov/',
        'https://www.irs.gov:8443/',
        'javascript:alert("https://www.irs.gov/")',
        '//www.irs.gov/publications/p501',
        '/publications/p501',
        ''
    ];
    for (const url of bad) assert.equal(irsUrl(url), null, url);
});
