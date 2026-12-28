import { readAuthConfig, whoAmI } from '../../../lib/auth.ts';

export const runtime = 'nodejs';

export function GET(request: Request): Response {
    return whoAmI(request, readAuthConfig(process.env));
}
