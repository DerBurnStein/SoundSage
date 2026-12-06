import { type NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { overLimit } from '@/lib/rate-limit';
import { importBatchSchema, persistImportedPlays, removeImportedPlays } from '@/lib/import-plays';
import { IMPORT_SERVICES, isOffered, type ImportService } from '@/lib/imports/types';
import logger from '@/lib/logger';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * POST /api/import/plays
 * One batch of plays read from an Apple Music export. The file itself is
 * parsed in the listener's browser (components/sources); only the plays are
 * sent here, up to a thousand at a time.
 *   body { service: 'apple_music', plays: ImportedPlay[] }
 *   200  { received, inserted }
 *   400  { error: 'not_offered' } for a service whose import is switched off
 * Sending the same plays again is harmless: they are recognised and skipped.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const { session, error } = await requireAuth();
  if (error) return error;

  // A large history is a few hundred batches sent one after another.
  if (await overLimit(req, session, 'import', 300)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '20' } });
  }

  const body = await req.json().catch(() => null);
  const parsed = importBatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  }
  if (!isOffered(parsed.data.service)) {
    return NextResponse.json({ error: 'not_offered' }, { status: 400 });
  }

  try {
    const result = await persistImportedPlays(session.userId, parsed.data.service, parsed.data.plays);
    return NextResponse.json(result);
  } catch (err) {
    logger.error({ userId: session.userId, err: String(err) }, 'import: could not record a batch');
    return NextResponse.json({ error: 'failed' }, { status: 500 });
  }
}

/**
 * DELETE /api/import/plays?service=apple_music | youtube_music
 * Takes back everything that service's import added — for an import that
 * went wrong, or a change of mind. Works for every service the importer has
 * ever read, including ones no longer offered: what was imported then can
 * still be removed now.
 *   200 { removed }
 */
export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const { session, error } = await requireAuth();
  if (error) return error;

  const service = new URL(req.url).searchParams.get('service') as ImportService | null;
  if (!service || !IMPORT_SERVICES.includes(service)) {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  }
  const removed = await removeImportedPlays(session.userId, service);
  logger.info({ userId: session.userId, service, removed }, 'import: plays removed');
  return NextResponse.json({ removed });
}
