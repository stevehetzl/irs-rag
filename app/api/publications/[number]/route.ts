import catalog from '../../../../catalog.json' with { type: 'json' };
import { readAuthConfig } from '../../../../lib/auth.ts';
import { removePublication } from '../../../../lib/load-api.ts';
import { connectLoads } from '../../../../lib/load-services.ts';

export const runtime = 'nodejs';

export async function DELETE(request: Request, { params }: { params: Promise<{ number: string }> }): Promise<Response> {
    const { number } = await params;
    return removePublication(request, number, {
        config: readAuthConfig(process.env),
        catalog,
        connect: connectLoads
    });
}
