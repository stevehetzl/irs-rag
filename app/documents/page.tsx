import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import catalog from '@/catalog.json';
import originals from '@/publications.json';
import { readAuthConfig } from '../../lib/auth.ts';
import { readSession } from '../../lib/session.ts';
import Masthead from '../masthead.tsx';
import Documents from './documents.tsx';

export const metadata: Metadata = { title: 'Documents' };

/** The owner's page. Anyone else gets a 404, and so does everyone with sign-in not set up. */
export default async function DocumentsPage() {
    // Read first, which keeps the page from being made once, at build time
    const cookie = (await headers()).get('cookie');
    const config = readAuthConfig(process.env);
    if (!config || !readSession(cookie, config)) notFound();

    return (
        <>
            <Masthead />
            <main className="wrap">
                <header className="intro">
                    <h1>Documents</h1>
                    <p>The publications that the answers come from.</p>
                </header>
                <Documents catalog={catalog} originals={originals.map(({ number }) => number)} />
            </main>

            <footer>
                <div className="wrap">
                    <p>
                        <Link href="/">Back to the questions</Link>
                    </p>
                </div>
            </footer>
        </>
    );
}
