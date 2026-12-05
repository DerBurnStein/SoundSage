import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { db } from '@/lib/db';
import { ensureFreshToken } from '@/lib/spotify-tokens';
import { hasPlaybackScopes } from '@/lib/playback';

export const dynamic = 'force-dynamic';

/**
 * GET /api/spotify/player-token
 *
 * Spotify's Web Playback SDK runs in the listener's browser and has to be
 * handed an access token there — that is how it is designed. This is the
 * one place a Spotify token leaves the server, so it is deliberately narrow:
 *   • only for the signed-in owner of the token (never the demo),
 *   • only once they have opted in to in-page playback (the token then
 *     carries the playback scopes they approved on Spotify's consent screen),
 *   • only the short-lived access token — never the refresh token.
 */
export async function GET(): Promise<NextResponse> {
  const { session, error } = await requireAuth();
  if (error) return error;

  const account = await db.spotifyAccount.findUnique({
    where: { userId: session.userId },
    select: { scopes: true },
  });
  if (!account || !hasPlaybackScopes(account.scopes)) {
    return NextResponse.json({ error: 'playback_not_enabled' }, { status: 403 });
  }

  try {
    const accessToken = await ensureFreshToken(session.userId);
    return NextResponse.json({ accessToken }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'spotify_unavailable' }, { status: 502 });
  }
}
