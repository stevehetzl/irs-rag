import Image from 'next/image';
import site from '@/site.json';
import { MAX_QUESTION_CHARACTERS } from '../lib/ask.ts';
import AskForm from './ask-form.tsx';

export default function Home() {
    return (
        <main>
            <div className="brand">
                {/* No alt text: the name is right beside it */}
                <Image src="/icon.svg" alt="" width={40} height={40} />
                <h1>{site.name}</h1>
            </div>
            <p>{site.description}</p>
            <AskForm maxLength={MAX_QUESTION_CHARACTERS} />
        </main>
    );
}
