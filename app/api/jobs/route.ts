// `after` keeps the function running once the response is sent. It and `maxDuration` stay here, as
// another host needs its own way to do that.
import { after } from 'next/server.js';
import catalog from '../../../catalog.json' with { type: 'json' };
import { readAuthConfig } from '../../../lib/auth.ts';
import { listJobs, startJob, type LoadApi } from '../../../lib/load-api.ts';
import { connectLoads } from '../../../lib/load-services.ts';

export const runtime = 'nodejs';
export const maxDuration = 300;

const api = (): LoadApi => ({ config: readAuthConfig(process.env), catalog, connect: connectLoads });

export function GET(request: Request): Promise<Response> {
    return listJobs(request, api(), after);
}

export function POST(request: Request): Promise<Response> {
    return startJob(request, api(), after);
}
