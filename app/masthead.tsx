import Image from 'next/image';
import Link from 'next/link';
import site from '@/site.json';
import { GitHubIcon } from './icons.tsx';
import OwnerMenu from './owner-menu.tsx';

const REPO = 'https://github.com/stevehetzl/irs-rag';

/** The top of every page: the name, and on the right the code and the owner's menu. */
export default function Masthead() {
    return (
        <div className="masthead">
            <p className="brand">
                <Link href="/">
                    {/* No alt text: the name is right beside it */}
                    <Image src="/icon.svg" alt="" width={32} height={32} />
                    {site.name}
                </Link>
            </p>
            <nav className="menu" aria-label="Site">
                <a className="code" href={REPO}>
                    <GitHubIcon />
                    <span>Code on GitHub</span>
                </a>
                <OwnerMenu />
            </nav>
        </div>
    );
}
