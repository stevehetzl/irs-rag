'use client';

import { Fragment, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { Answer } from '../lib/answer.ts';
import { sendQuestion, type Outcome } from '../lib/ask-client.ts';
import { dateLabel, irsUrl, numberCitations } from '../lib/citations.ts';

const EXAMPLES = [
    'Who can I claim as a dependent?',
    'Which medical expenses can I deduct?',
    'Do I qualify for the earned income credit?'
];

type State = { kind: 'idle' | 'waiting' } | Outcome;

/** The question box and what came of the question. `maxLength` is the longest question the API takes. */
export default function AskForm({ maxLength }: { maxLength: number }) {
    const [question, setQuestion] = useState('');
    const [state, setState] = useState<State>({ kind: 'idle' });
    const box = useRef<HTMLTextAreaElement>(null);
    // A ref, as a second submit can come before the waiting state is rendered
    const busy = useRef(false);
    const waiting = state.kind === 'waiting';

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (busy.current) return;
        busy.current = true;
        setState({ kind: 'waiting' });
        setState(await sendQuestion(question));
        busy.current = false;
    }

    function submitOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
    }

    function fill(example: string) {
        if (busy.current) return;
        setQuestion(example);
        box.current?.focus();
    }

    return (
        <>
            <form onSubmit={submit}>
                <label htmlFor="question">Your question</label>
                <textarea
                    id="question"
                    ref={box}
                    rows={3}
                    maxLength={maxLength}
                    value={question}
                    readOnly={waiting}
                    aria-describedby="notice"
                    onChange={(event) => setQuestion(event.target.value)}
                    onKeyDown={submitOnEnter}
                />
                <p id="notice" className="notice">
                    This is a demo. It is not tax advice and is not affiliated with the IRS. Don’t enter personal
                    details, such as Social Security numbers.
                </p>
                {/* Not `disabled`, which would take the keyboard focus away */}
                <button type="submit" className="ask" aria-disabled={waiting}>
                    Ask
                </button>
            </form>

            <ul className="examples" aria-label="Example questions">
                {EXAMPLES.map((example) => (
                    <li key={example}>
                        <button type="button" aria-disabled={waiting} onClick={() => fill(example)}>
                            {example}
                        </button>
                    </li>
                ))}
            </ul>

            {/* Always on the page: a screen reader may miss a region that arrives with its text */}
            <p role="status" className={state.kind === 'answer' ? 'visually-hidden' : `message ${state.kind}`}>
                {statusText(state)}
            </p>
            <p role="alert" className="message problem">
                {state.kind === 'limit' || state.kind === 'error' ? state.message : ''}
            </p>

            {state.kind === 'answer' && <AnswerView answer={state} />}
        </>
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

/** The answer and its sources. All of their text is rendered as text, never as HTML. */
function AnswerView({ answer }: { answer: Extract<Answer, { kind: 'answer' }> }) {
    const { parts, sources } = numberCitations(answer.parts, answer.sources);
    return (
        <>
            <section aria-labelledby="answer-heading">
                <h2 id="answer-heading">Answer</h2>
                <p className="answer">
                    {parts.map(({ text, space, citations }, index) => (
                        <Fragment key={index}>
                            {text}
                            {citations.map((number) => (
                                <sup key={number}>
                                    <a href={`#source-${number}`} aria-label={`Source ${number}`}>
                                        [{number}]
                                    </a>
                                </sup>
                            ))}
                            {space}
                        </Fragment>
                    ))}
                </p>
            </section>
            <section aria-labelledby="sources-heading">
                <h2 id="sources-heading">Sources</h2>
                <ol className="sources">
                    {sources.map((source) => {
                        const { id, number, publication, title, headings, url, text } = source;
                        const link = irsUrl(url);
                        return (
                            // Focusable, so that following a citation moves the focus here
                            <li key={id} id={`source-${number}`} tabIndex={-1}>
                                <h3>
                                    Publication {publication}: {title}
                                </h3>
                                <p>{dateLabel(source)}</p>
                                {headings.length > 0 && <p>Section: {headings.join(' › ')}</p>}
                                {link && (
                                    <p>
                                        <a href={link} target="_blank" rel="noopener noreferrer">
                                            Read on irs.gov (opens in a new tab)
                                        </a>
                                    </p>
                                )}
                                <details>
                                    <summary>Passage text</summary>
                                    <p className="passage">{text}</p>
                                </details>
                            </li>
                        );
                    })}
                </ol>
            </section>
        </>
    );
}
