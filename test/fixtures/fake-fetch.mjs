// Preloaded with `node --import` to run a script with no network. It stands in for irs.gov, with
// the made-up publication under whatever number is asked for, and for Voyage.
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('publication.html', import.meta.url), 'utf8');

globalThis.fetch = async (url, init) => {
    const number = /^https:\/\/www\.irs\.gov\/publications\/p(\d+)$/.exec(url)?.[1];
    if (number) {
        if (number === process.env.FAKE_MISSING) return new Response('Not found', { status: 404 });
        return new Response(page.replaceAll('999', number));
    }
    if (url === 'https://api.voyageai.com/v1/embeddings') {
        const data = JSON.parse(init.body).input.map((_, index) => ({ index, embedding: new Array(1024).fill(0) }));
        return Response.json({ data });
    }
    throw new Error('The fake has no answer for this address');
};
