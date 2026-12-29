import catalog from '../../../catalog.json' with { type: 'json' };
import { readAuthConfig } from '../../../lib/auth.ts';
import { listPublications } from '../../../lib/load-api.ts';
import { connectLoads } from '../../../lib/load-services.ts';

export const runtime = 'nodejs';

export function GET(request: Request): Promise<Response> {
    return listPublications(request, { config: readAuthConfig(process.env), catalog, connect: connectLoads });
}
