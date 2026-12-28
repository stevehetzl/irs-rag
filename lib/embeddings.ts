/** Turns text into vectors. The app depends on this, so that a model can be swapped. */
export interface Embedder {
    model: string;
    /** The length of every vector. */
    dimensions: number;
    /** One vector for each text, in the same order. */
    embedDocuments(texts: string[]): Promise<number[][]>;
    embedQuery(text: string): Promise<number[]>;
}
