import site from '@/site.json';
import { MAX_QUESTION_CHARACTERS } from '../lib/ask.ts';
import AskForm from './ask-form.tsx';

export default function Home() {
    return (
        <main>
            <h1>{site.name}</h1>
            <p>{site.description}</p>
            <AskForm maxLength={MAX_QUESTION_CHARACTERS} />
        </main>
    );
}
