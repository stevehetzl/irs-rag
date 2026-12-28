import { readAuthConfig, startSignIn } from '../../../lib/auth.ts';

export const runtime = 'nodejs';
// The settings are read, and the `state` made, for each request, never at the build
export const dynamic = 'force-dynamic';

export function GET(): Response {
    return startSignIn(readAuthConfig(process.env));
}
