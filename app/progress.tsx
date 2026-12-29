import { barOf, stagesOf, timeTaken, type JobView } from '../lib/load-view.ts';

const STAGE_STATES = { done: 'done', current: 'in progress', todo: 'not started' };

/** The stages of an unfinished load, the embedding's bar and the time it has taken. */
export default function Progress({ job, now }: { job: JobView; now: number }) {
    const bar = barOf(job);
    return (
        <>
            <ol className="stages" aria-label={`Stages of Publication ${job.publication}`}>
                {stagesOf(job.status).map(({ name, state }) => (
                    <li key={name} className={state} aria-current={state === 'current' ? 'step' : undefined}>
                        {name}
                        <span className="visually-hidden">, {STAGE_STATES[state]}</span>
                    </li>
                ))}
            </ol>
            {bar && (
                <>
                    <progress
                        max={bar.total}
                        value={bar.done}
                        aria-label={`Embedding Publication ${job.publication}`}
                        aria-valuetext={bar.label}
                    />
                    <p className="count">{bar.label}</p>
                </>
            )}
            <p className="notice">
                {job.status === 'waiting' && 'Waiting for its turn · '}
                {timeTaken(job, now)} since you asked
            </p>
        </>
    );
}
