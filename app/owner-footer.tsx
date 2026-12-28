'use client';

import { useEffect, useState } from 'react';
import { readMe, type Me } from '../lib/me-client.ts';

/**
 * The owner's sign-in, or their login and sign-out. It asks from the browser, so the pages stay
 * static, and shows nothing when sign-in is not set up.
 */
export default function OwnerFooter() {
    const [me, setMe] = useState<Me | null>(null);
    useEffect(() => {
        readMe().then(setMe);
    }, []);
    if (!me) return null;
    return (
        <footer>
            {me.login ? (
                // A plain form, as signing out is a POST
                <form method="post" action="/auth/signout">
                    Signed in as {me.login} · <button type="submit">Sign out</button>
                </form>
            ) : (
                // Not `Link`, which would fetch the route ahead of time
                <a href="/auth/github">Owner sign-in</a>
            )}
        </footer>
    );
}
