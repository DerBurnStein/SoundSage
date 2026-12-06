// Download everything SoundSage has recorded for the signed-in user.
//
//   GET /api/account/export            → CSV (opens in any spreadsheet)
//   GET /api/account/export?format=json → JSON
//
// The history is streamed a page at a time, oldest play first, so a
// decade-long import exports without holding it all in memory.

import { type NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { db } from '@/lib/db';
import { redis } from '@/lib/redis';
import { csvRow } from '@/lib/csv';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

const PAGE = 2000;

const SOURCE_LABEL: Record<string, string> = {
  recently_played: 'recorded',
  currently_playing: 'recorded',
  extended_history: 'spotify_export',
  lastfm_import: 'lastfm',
  apple_music_export: 'apple_music',
  youtube_music_takeout: 'youtube_music',
  synthetic: 'estimated',
};

export async function GET(req: NextRequest): Promise<Response> {
  // Demo visitors may export the sample data — it shows what they'd get.
  const { session, error } = await requireAuth({ allowDemo: true });
  if (error) return error;
  const { userId } = session;

  // One export at a time per user; it is the heaviest read in the app.
  const lockKey = `export:lock:${userId}`;
  try {
    const ok = await redis.set(lockKey, '1', 'EX', 20, 'NX');
    if (ok !== 'OK') {
      return NextResponse.json(
        { error: 'An export was just started — give it a few seconds.' },
        { status: 429, headers: { 'Retry-After': '20' } }
      );
    }
  } catch {
    // Redis down: allow the export rather than block a data-access request.
  }

  const format = req.nextUrl.searchParams.get('format') === 'json' ? 'json' : 'csv';
  const stamp = new Date().toISOString().slice(0, 10);
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (text: string) => controller.enqueue(encoder.encode(text));
      try {
        if (format === 'csv') {
          // The byte-order mark makes Excel read the file as UTF-8, which
          // matters for any title that isn't plain ASCII.
          write('\uFEFF');
          write(
            csvRow([
              'played_at_utc',
              'track',
              'artists',
              'album',
              'ms_played',
              'track_length_ms',
              'source',
              'spotify_track_id',
            ])
          );
        } else {
          write(`{"exportedAt":${JSON.stringify(new Date().toISOString())},"plays":[`);
        }

        let cursor: bigint | null = null;
        let first = true;
        for (;;) {
          const rows: { id: bigint; trackId: string; playedAt: Date; msPlayed: number | null; source: string }[] =
            await db.listeningEvent.findMany({
              where: { userId },
              orderBy: [{ playedAt: 'asc' }, { id: 'asc' }],
              take: PAGE,
              ...(cursor !== null ? { cursor: { id: cursor }, skip: 1 } : {}),
              select: { id: true, trackId: true, playedAt: true, msPlayed: true, source: true },
            });
          if (rows.length === 0) break;
          cursor = rows[rows.length - 1]!.id;

          const tracks = await db.track.findMany({
            where: { id: { in: [...new Set(rows.map((r) => r.trackId))] } },
            select: { id: true, name: true, artistNames: true, albumName: true, durationMs: true },
          });
          const byId = new Map(tracks.map((t) => [t.id, t]));

          let chunk = '';
          for (const r of rows) {
            const t = byId.get(r.trackId);
            const source = SOURCE_LABEL[r.source] ?? r.source;
            if (format === 'csv') {
              chunk += csvRow([
                r.playedAt.toISOString(),
                t?.name ?? '',
                (t?.artistNames ?? []).join('; '),
                t?.albumName ?? '',
                r.msPlayed ?? '',
                t?.durationMs || '',
                source,
                r.trackId,
              ]);
            } else {
              chunk +=
                (first ? '' : ',') +
                JSON.stringify({
                  playedAt: r.playedAt.toISOString(),
                  track: t?.name ?? null,
                  artists: t?.artistNames ?? [],
                  album: t?.albumName ?? null,
                  msPlayed: r.msPlayed,
                  trackLengthMs: t?.durationMs || null,
                  source,
                  spotifyTrackId: r.trackId,
                });
              first = false;
            }
          }
          write(chunk);
          if (rows.length < PAGE) break;
        }

        if (format === 'json') write(']}');
        controller.close();
      } catch (err) {
        controller.error(err);
      } finally {
        await redis.del(lockKey).catch(() => undefined);
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="soundsage-history-${stamp}.${format}"`,
      'Cache-Control': 'no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
