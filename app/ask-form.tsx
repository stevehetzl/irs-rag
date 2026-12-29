'use client';

import { Fragment, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { answerBlocks, type AnswerBlock, type Inline } from '../lib/answer-blocks.ts';
import { sendQuestion, type Outcome } from '../lib/ask-client.ts';
import { dateLabel, irsUrl, numberCitations, type NumberedSource } from '../lib/citations.ts';

const EXAMPLES = [
    'Who can I claim as a dependent?',
    'Which medical expenses can I deduct?',
    'Do I qualify for the earned income credit?'
];

type State = { kind: 'idle' | 'waiting' } | Outcome;

/**
 * The question box and what came of the question. `maxLength` is the longest question the API takes.
 * `library`, what the answers come from, is shown beside it until an answer's own sources are.
 */
export default function AskForm({ maxLength, library }: { maxLength: number; library: ReactNode }) {
    const [question, setQuestion] = useState('');
    const [state, setState] = useState<State>({ kind: 'idle' });
    const box = useRef<HTMLTextAreaElement>(null);
    // Cancels the question being answered; null when there is none. A ref, as a second submit can come
    // before the waiting state is rendered
    const pending = useRef<AbortController>(null);
    const waiting = state.kind === 'waiting';
    const answer = state.kind === 'answer' ? numberCitations(state.parts, state.sources) : null;

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (pending.current) return;
        const controller = new AbortController();
        pending.current = controller;
        setState({ kind: 'waiting' });
        const outcome = await sendQuestion(question, fetch, controller.signal);
        // Cancelled, and another question may be waiting by now
        if (pending.current !== controller) return;
        pending.current = null;
        setState(outcome);
    }

    /** Stops waiting and keeps the question, to change it or ask it again. */
    function cancel() {
        pending.current?.abort();
        pending.current = null;
        setState({ kind: 'idle' });
        // The button goes away, and the focus would go with it
        box.current?.focus();
    }

    function clear() {
        setQuestion('');
        setState({ kind: 'idle' });
        box.current?.focus();
    }

    function submitOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
    }

    function fill(example: string) {
        if (pending.current) return;
        setQuestion(example);
        box.current?.focus();
    }

    return (
        <div className="ask-layout">
            <div className="ask-column">
                <form className="composer" onSubmit={submit}>
                    <label htmlFor="question" className="visually-hidden">
                        Your question
                    </label>
                    <textarea
                        id="question"
                        ref={box}
                        rows={3}
                        maxLength={maxLength}
                        value={question}
                        readOnly={waiting}
                        placeholder="Ask about dependents, deductions, credits…"
                        aria-describedby="notice"
                        onChange={(event) => setQuestion(event.target.value)}
                        onKeyDown={submitOnEnter}
                    />
                    {/* The box looks like one field, so a click beside the button goes to the question too */}
                    <div
                        className="submit-row"
                        onClick={(event) => {
                            if (!(event.target as Element).closest('button')) box.current?.focus();
                        }}
                    >
                        <p id="notice" className="notice">
                            Each question is answered on its own. Not tax advice. Leave out personal details, such as
                            Social Security numbers.
                        </p>
                        <div className="ask-buttons">
                            {!waiting && (question || state.kind !== 'idle') && (
                                <button type="button" className="quiet" onClick={clear}>
                                    Clear
                                </button>
                            )}
                            {/* Not `disabled`, which would take the keyboard focus away */}
                            <button type="submit" className="ask" aria-disabled={waiting}>
                                Ask
                            </button>
                        </div>
                    </div>
                </form>

                {!waiting && !answer && (
                    <ul className="examples" aria-label="Example questions">
                        {EXAMPLES.map((example) => (
                            <li key={example}>
                                <button type="button" onClick={() => fill(example)}>
                                    {example}
                                </button>
                            </li>
                        ))}
                    </ul>
                )}

                {/* Always on the page: a screen reader may miss a region that arrives with its text */}
                <div className="status-row">
                    <p role="status" className={state.kind === 'answer' ? 'visually-hidden' : `message ${state.kind}`}>
                        {statusText(state)}
                    </p>
                    {/* Away from Clear, which a click could hit instead just as the answer arrives */}
                    {waiting && (
                        <button type="button" className="quiet" onClick={cancel}>
                            Cancel
                        </button>
                    )}
                </div>
                <p role="alert" className="message problem">
                    {state.kind === 'limit' || state.kind === 'error' ? state.message : ''}
                </p>

                {answer && <AnswerText blocks={answerBlocks(answer.parts)} />}
            </div>
            <aside className="side">{answer ? <Sources sources={answer.sources} /> : library}</aside>
        </div>
    );
}

function statusText(state: State): string {
    switch (state.kind) {
        case 'waiting':
            return 'Working on your answer. This can take up to a minute.';
        case 'answer':
            return 'Your answer is ready below, with its sources.';
        case 'no-answer':
            return 'No answer: the publications loaded here don’t answer this question. Try asking it another way.';
        default:
            return '';
    }
}

/** The answer, with the words that cite a source marked. Its text is rendered as text, never as HTML. */
function AnswerText({ blocks }: { blocks: AnswerBlock[] }) {
    return (
        <section className="answer" aria-labelledby="answer-heading">
            <h2 id="answer-heading">Answer</h2>
            {blocks.map((block, index) => {
                if (block.kind === 'heading') return <h3 key={index}>{block.text}</h3>;
                if (block.kind === 'paragraph') {
                    return (
                        <p key={index}>
                            <Words inlines={block.inlines} />
                        </p>
                    );
                }
                const items = block.items.map(({ label, inlines }, item) => (
                    <li key={item}>
                        {label && <strong>{label}:</strong>}
                        <Words inlines={inlines} />
                    </li>
                ));
                if (block.start === null) return <ul key={index}>{items}</ul>;
                return (
                    <ol key={index} start={block.start}>
                        {items}
                    </ol>
                );
            })}
        </section>
    );
}

function Words({ inlines }: { inlines: Inline[] }) {
    return inlines.map(({ text, marked, citations }, index) => (
        <Fragment key={index}>
            {marked ? <mark>{text}</mark> : text}
            {citations.map((number) => (
                <sup key={number}>
                    <a href={`#source-${number}`} aria-label={`Source ${number}`}>
                        {number}
                    </a>
                </sup>
            ))}
        </Fragment>
    ));
}

/** The passages an answer cites. All of their text is rendered as text, never as HTML. */
function Sources({ sources }: { sources: NumberedSource[] }) {
    return (
        <section aria-labelledby="sources-heading">
            <h2 id="sources-heading">Sources</h2>
            <ol className="sources">
                {sources.map((source) => {
                    const { id, number, publication, title, headings, url, text } = source;
                    const link = irsUrl(url);
                    return (
                        // Focusable, so that following a citation moves the focus here
                        <li key={id} id={`source-${number}`} tabIndex={-1}>
                            <span className="number" aria-hidden="true">
                                {number}
                            </span>
                            <div>
                                <h3>{headings.at(-1) ?? title}</h3>
                                <p className="notice">
                                    Publication {publication}, {dateLabel(source).toLowerCase()}
                                </p>
                                <details>
                                    <summary>Read the passage</summary>
                                    <p className="passage">{text}</p>
                                </details>
                                {link && (
                                    <a href={link} target="_blank" rel="noopener noreferrer">
                                        See it on irs.gov<span className="visually-hidden"> (opens in a new tab)</span>
                                    </a>
                                )}
                            </div>
                        </li>
                    );
                })}
            </ol>
        </section>
    );
}
