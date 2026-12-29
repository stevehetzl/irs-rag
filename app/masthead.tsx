import Image from 'next/image';
import Link from 'next/link';
import site from '@/site.json';
import { GitHubIcon } from './icons.tsx';
import { Bell } from './notifications.tsx';
import OwnerMenu from './owner-menu.tsx';

const REPO = 'https://github.com/stevehetzl/irs-rag';

/** The top of every page: the name, and on the right the code, the owner's menu and bell. */
export default function Masthead() {
    return (
        <header className="masthead">
            <div className="wrap">
            <p className="brand">
                <Link href="/">
                    {/* No alt text: the name is right beside it */}
                    <Image src="/icon.svg" alt="" width={24} height={24} />
                    {site.name}
                </Link>
            </p>
            <nav className="menu" aria-label="Site">
                <a className="code" href={REPO}>
                    <GitHubIcon />
                    <span>GitHub</span>
                </a>
                <OwnerMenu />
                <Bell />
            </nav>
            </div>
        </header>
    );
}
