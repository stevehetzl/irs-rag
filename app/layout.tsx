import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import site from '@/site.json';
import './globals.css';
import OwnerFooter from './owner-footer.tsx';

export const metadata: Metadata = {
    title: { default: site.name, template: `%s · ${site.name}` },
    description: site.description
};

export default function RootLayout({ children }: { children: ReactNode }) {
    return (
        <html lang="en">
            <body>
                {children}
                <OwnerFooter />
            </body>
        </html>
    );
}
