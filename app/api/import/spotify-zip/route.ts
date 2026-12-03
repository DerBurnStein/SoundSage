import { type NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { requireAuth } from '@/lib/session';
import { runImport } from '@/lib/import-runner';
import { db } from '@/lib/db';
import logger from '@/lib/logger';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Cap upload size at 100MB. Spotify Extended Streaming History exports for
// even very heavy listeners are typically <50MB, so this is generous.
const MAX_BYTES = 100 * 1024 * 1024;

// Cloud Run default request body limit is 32MB. Production deploys should
// either raise this with --request-timeout or switch to the GCS signed-URL
// flow (Phase 7 deploy work).
export const maxDuration = 600; // seconds — Cloud Run job-style processing
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Accepts a Spotify Extended Streaming History ZIP and imports it.
 *
 * The import runs inside this request rather than after it: Cloud Run only
 * gives the container CPU while a request is open, so a "background" import
 * would crawl. The browser supplies the job id up front (form field
 * `jobId`) and polls /status?jobId= for progress while this call is still
 * in flight; the response arrives when the import has finished.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const { session, error } = await requireAuth();
  if (error) return error;

  const { userId } = session;

  // Parse multipart form data
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch (err) {
    logger.warn({ userId, err: String(err) }, 'Import: unreadable upload body');
    return NextResponse.json(
      { error: 'The upload didn’t arrive intact. Try again.' },
      { status: 400 }
    );
  }

  const file = formData.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'No file was attached.' }, { status: 400 });
  }

  if (file.size === 0) {
    return NextResponse.json({ error: 'That file is empty.' }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: 'That file is larger than the 100 MB this importer accepts.' },
      { status: 413 }
    );
  }

  // Pull the whole ZIP into a Buffer. unzipper.Open.buffer needs random
  // access; we can't stream this part. Streaming is preserved INSIDE each
  // JSON file, which is where the memory pressure actually lives.
  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  const requestedId = formData.get('jobId');
  const jobId =
    typeof requestedId === 'string' && UUID_RE.test(requestedId) ? requestedId : randomUUID();
  logger.info({ jobId, userId, sizeBytes: buffer.byteLength }, 'Import: ZIP received');

  // Choosing this path completes onboarding, whatever happens next — a
  // failed upload shouldn't trap the user behind the welcome dialog.
  await db.user
    .update({
      where: { id: userId },
      data: { onboardingCompletedAt: new Date(), onboardingChoice: 'esh' },
    })
    .catch((err) => logger.warn({ userId, err: String(err) }, 'Import: onboarding flag failed'));

  // runImport records its own failures in the job state and never throws.
  await runImport(jobId, userId, buffer).catch((err) => {
    logger.error({ jobId, userId, err: String(err) }, 'Import: runner crashed');
  });

  return NextResponse.json({ jobId, status: 'finished' });
}
