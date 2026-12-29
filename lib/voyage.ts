import type { Embedder } from './embeddings.ts';

const ENDPOINT = 'https://api.voyageai.com/v1/embeddings';
const MODEL = 'voyage-4';
const DIMENSIONS = 1024;

/** The most texts in one request. */
export const MAX_BATCH_TEXTS = 1000;
/**
 * The most characters in one request. The API limits a request's tokens, and there are normally
 * fewer of those than characters, so this stays well inside that limit without a tokenizer.
 */
export const MAX_BATCH_CHARACTERS = 120_000;
/** How many times a request that got a 429, a 5xx or no whole reply is sent again, unless another number is given. */
export const MAX_RETRIES = 3;
const FIRST_RETRY_DELAY_MS = 1000;

type InputType = 'document' | 'query';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * An embedder that calls Voyage. Its errors are written here and carry nothing from the request or
 * the response, either of which could repeat the key.
 */
export function createVoyageEmbedder(
    apiKey: string,
    fetch: typeof globalThis.fetch,
    wait: (ms: number) => Promise<unknown> = sleep,
    maxRetries: number = MAX_RETRIES
): Embedder {
    /** The text of the reply. */
    async function send(texts: string[], inputType: InputType): Promise<string> {
        const init = {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: MODEL,
                input: texts,
                input_type: inputType,
                output_dimension: DIMENSIONS,
                // A text that is too long is an error, not silently cut short
                truncation: false
            })
        };
        for (let retry = 0; ; retry++) {
            let status: number | null = null;
            try {
                const response = await fetch(ENDPOINT, init);
                // Read here, as a reply can also break off or time out half way
                if (response.ok) return await response.text();
                status = response.status;
            } catch {
                // No whole reply came: the connection failed or timed out
            }
            const retryable = status === null || status === 429 || status >= 500;
            if (!retryable || retry === maxRetries) {
                if (status === null) throw new Error('Voyage request failed without a response');
                throw Object.assign(new Error(`Voyage request failed with status ${status}`), { status });
            }
            await wait(FIRST_RETRY_DELAY_MS * 2 ** retry);
        }
    }

    async function embed(texts: string[], inputType: InputType): Promise<number[][]> {
        const reply = await send(texts, inputType);
        let body: unknown;
        try {
            body = JSON.parse(reply);
        } catch {
            throw new Error('Voyage response was not readable JSON');
        }
        return readVectors(body, texts.length);
    }

    return {
        model: MODEL,
        dimensions: DIMENSIONS,
        async embedDocuments(texts) {
            const vectors: number[][] = [];
            // One at a time, to go easy on the rate limit
            for (const batch of toBatches(texts)) vectors.push(...(await embed(batch, 'document')));
            return vectors;
        },
        async embedQuery(text) {
            const [vector] = await embed([text], 'query');
            return vector;
        }
    };
}

/** Splits the texts, in order, into batches within the limits. A text over the limit goes alone. */
function toBatches(texts: string[]): string[][] {
    const batches: string[][] = [];
    let batch: string[] = [];
    let characters = 0;
    for (const text of texts) {
        if (batch.length === MAX_BATCH_TEXTS || (batch.length && characters + text.length > MAX_BATCH_CHARACTERS)) {
            batches.push(batch);
            batch = [];
            characters = 0;
        }
        batch.push(text);
        characters += text.length;
    }
    if (batch.length) batches.push(batch);
    return batches;
}

/** The vectors in a response, put in the order of the texts by the index each one carries. */
function readVectors(body: unknown, count: number): number[][] {
    const data = (body as { data?: unknown } | null)?.data;
    if (!Array.isArray(data) || data.length !== count) {
        throw new Error(`Voyage response did not have ${count} embeddings`);
    }
    const vectors = new Array<number[]>(count);
    for (const item of data) {
        const { index, embedding } = (item ?? {}) as { index?: unknown; embedding?: unknown };
        if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= count || vectors[index]) {
            throw new Error('Voyage response had a missing, repeated or unknown index');
        }
        if (!Array.isArray(embedding) || embedding.length !== DIMENSIONS || !embedding.every(Number.isFinite)) {
            throw new Error(`Voyage response had an embedding that was not ${DIMENSIONS} numbers`);
        }
        vectors[index] = embedding;
    }
    return vectors;
}
