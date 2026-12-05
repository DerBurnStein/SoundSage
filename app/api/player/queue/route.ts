import { type NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { db } from '@/lib/db';
import type { PlayerTrack } from '@/lib/playback';
import { cleanTrackName } from '@/components/primitives';

export const dynamic = 'force-dynamic';

const LIMIT = 30;

interface Row {
  id: string;
  name: string;
  artistNames: string[];
  albumName: string | null;
  imageUrl: string | null;
  durationMs: number | null;
}

/**
 * GET /api/player/queue?artist=<artistId> | ?album=<albumId>
 * What pressing play on an artist or an album queues up: the listener's own
 * most-played tracks by that artist / from that album, most played first.
 * Open to the demo.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const { session, error } = await requireAuth({ allowDemo: true });
  if (error) return error;

  const params = new URL(req.url).searchParams;
  const artist = params.get('artist');
  const album = params.get('album');
  const key = artist ?? album ?? '';
  if (!key || key.length > 200 || (artist && album)) {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  }

  // Albums without a Spotify id are charted under "name:<lowercased name>"
  // (see getTopAlbums); match them the same way here.
  let filter: string;
  let value: string;
  if (artist) {
    filter = `$2 = ANY(t."artistIds")`;
    value = artist;
  } else if (key.startsWith('name:')) {
    filter = `lower(t."albumName") = $2 AND COALESCE(t."albumId", '') = ''`;
    value = key.slice('name:'.length);
  } else {
    filter = `t."albumId" = $2`;
    value = key;
  }

  const rows = await db.$queryRawUnsafe<Row[]>(
    `SELECT t.id, t.name, t."artistNames", t."albumName", t."imageUrl", t."durationMs"
     FROM listening_events e
     JOIN tracks t ON t.id = e."trackId"
     WHERE e."userId" = $1 AND ${filter}
     GROUP BY t.id
     ORDER BY COUNT(*) DESC, t.name
     LIMIT ${LIMIT}`,
    session.userId,
    value
  );

  const tracks: PlayerTrack[] = rows.map((r) => ({
    id: r.id,
    name: cleanTrackName(r.name),
    artist: r.artistNames.join(', '),
    album: r.albumName,
    imageUrl: r.imageUrl || null,
    durationMs: r.durationMs && r.durationMs > 0 ? r.durationMs : null,
  }));
  return NextResponse.json({ tracks }, { headers: { 'Cache-Control': 'private, no-store' } });
}
