import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import catalog from '@/catalog.json';
import site from '@/site.json';
import { readAuthConfig } from '../../lib/auth.ts';
import { readSession } from '../../lib/session.ts';
import { Bell } from '../notifications.tsx';
import OwnerSignIn from '../owner-sign-in.tsx';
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
            <main>
                <div className="band">
                    <div className="wrap">
                        <div className="masthead">
                            <p className="brand">
                                {/* No alt text: the name is right beside it */}
                                <Image src="/icon.svg" alt="" width={32} height={32} />
                                <Link href="/">{site.name}</Link>
                            </p>
                            <Bell />
                        </div>
                        <h1>Documents</h1>
                        <p className="lede">The publications that the answers come from.</p>
                    </div>
                </div>

                <div className="wrap">
                    <Documents catalog={catalog} />
                </div>
            </main>

            <footer>
                <div className="wrap">
                    <p>
                        <Link href="/">Back to the questions</Link>
                    </p>
                    <OwnerSignIn />
                </div>
            </footer>
        </>
    );
}
