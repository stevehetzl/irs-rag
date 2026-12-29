import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import catalog from '@/catalog.json';
import site from '@/site.json';
import './globals.css';
import NotificationsProvider from './notifications.tsx';

export const metadata: Metadata = {
    title: { default: site.name, template: `%s · ${site.name}` },
    description: site.description
};

export default function RootLayout({ children }: { children: ReactNode }) {
    return (
        <html lang="en">
            <body>
                <NotificationsProvider catalog={catalog.map(({ number, title }) => ({ number, title }))}>
                    {children}
                </NotificationsProvider>
            </body>
        </html>
    );
}
