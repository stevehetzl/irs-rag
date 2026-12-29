'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { readMe, type Me } from '../lib/me-client.ts';

/**
 * The owner's sign-in, or the link to their documents, their login and sign-out. It asks from the
 * browser, so the pages stay static, and shows nothing when sign-in is not set up.
 */
export default function OwnerMenu() {
    const [me, setMe] = useState<Me | null>(null);
    const path = usePathname();
    useEffect(() => {
        readMe().then(setMe);
    }, []);
    if (!me) return null;
    if (!me.login) {
        // Not `Link`, which would fetch the route ahead of time
        return <a href="/auth/github">Owner sign-in</a>;
    }
    return (
        <>
            <Link href="/documents" aria-current={path === '/documents' ? 'page' : undefined}>
                Documents
            </Link>
            {/* A plain form, as signing out is a POST */}
            <form method="post" action="/auth/signout">
                <span>
                    <span className="visually-hidden">Signed in as </span>
                    {me.login}
                </span>
                <button type="submit">Sign out</button>
            </form>
        </>
    );
}
