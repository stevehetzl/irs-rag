import catalog from '../../../../catalog.json' with { type: 'json' };
import { readAuthConfig } from '../../../../lib/auth.ts';
import { seeJobs, type LoadApi } from '../../../../lib/load-api.ts';
import { connectLoads } from '../../../../lib/load-services.ts';

export const runtime = 'nodejs';

const api = (): LoadApi => ({ config: readAuthConfig(process.env), catalog, connect: connectLoads });

export function POST(request: Request): Promise<Response> {
    return seeJobs(request, api());
}
