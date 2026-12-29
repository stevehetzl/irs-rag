// A further run of the waiting jobs, with the time of a request of its own. `after` and `maxDuration`
// stay here, as in ../route.ts.
import { after } from 'next/server.js';
import catalog from '../../../../catalog.json' with { type: 'json' };
import { readAuthConfig } from '../../../../lib/auth.ts';
import { runJobs } from '../../../../lib/load-api.ts';
import { connectLoads } from '../../../../lib/load-services.ts';

export const runtime = 'nodejs';
export const maxDuration = 300;

export function POST(request: Request): Promise<Response> {
    return runJobs(request, { config: readAuthConfig(process.env), catalog, connect: connectLoads }, after);
}
