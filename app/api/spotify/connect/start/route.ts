import { type NextRequest, NextResponse } from 'next/server';
import { randomBytes, createHash } from 'crypto';
import { requireAuth } from '@/lib/session';
import { redis } from '@/lib/redis';
import { db } from '@/lib/db';
import { BASE_SCOPES, PLAYBACK_SCOPES, hasPlaybackScopes } from '@/lib/playback';

/**
 * POST /api/spotify/connect/start
 * Begins the Spotify authorisation hand-off and returns the URL to send the
 * browser to.
 *
 * Body (optional):
 *   { "playback": true }  — also ask for the permissions that full-track
 *     playback in the page needs. Those are never requested unless the
 *     listener asks for them; a plain connect stays read-only.
 *   { "playlists": true } — the listener is adding playlist access to a
 *     connection made before the Listen page existed. Playlists are part of
 *     every connect now, so this only changes what they are told afterwards.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const { session, error } = await requireAuth();
  if (error) return error;

  const body = (await req.json().catch(() => null)) as { playback?: unknown; playlists?: unknown } | null;
  const asksForPlayback = body?.playback === true;
  const asksForPlaylists = body?.playlists === true;

  // Spotify issues a token for exactly the scopes requested this time, so a
  // listener who already enabled playback has to be asked for it again on
  // any later reconnect or it would silently switch off.
  const existing = await db.spotifyAccount.findUnique({
    where: { userId: session.userId },
    select: { scopes: true, needsReconnect: true },
  });
  const withPlayback = asksForPlayback || hasPlaybackScopes(existing?.scopes);
  const scopes = (withPlayback ? [...BASE_SCOPES, ...PLAYBACK_SCOPES] : BASE_SCOPES).join(' ');
  // Adding a permission to a healthy connection: the callback can skip the
  // first-run sync and say what was switched on rather than "connected".
  const healthy = !!existing && !existing.needsReconnect;
  const upgrade: 'playback' | 'playlists' | false = !healthy
    ? false
    : asksForPlayback
      ? 'playback'
      : asksForPlaylists
        ? 'playlists'
        : false;

  // Generate PKCE code verifier (43–128 URL-safe chars)
  const verifier = randomBytes(48).toString('base64url').slice(0, 96);

  // Compute code challenge: base64url(sha256(verifier))
  const challenge = createHash('sha256').update(verifier).digest('base64url');

  // CSRF state token
  const state = randomBytes(24).toString('hex');

  // Store verifier + userId in Redis keyed by state (10-min TTL).
  // Using Redis instead of a cookie avoids the cross-origin problem:
  // the user is on localhost:3000 but Spotify redirects to 127.0.0.1:3000,
  // and cookies don't cross those host boundaries.
  await redis.set(
    `spotify_pkce:${state}`,
    JSON.stringify({ verifier, userId: session.userId, upgrade }),
    'EX',
    600
  );

  const params = new URLSearchParams({
    client_id: process.env.SPOTIFY_CLIENT_ID!,
    response_type: 'code',
    redirect_uri: process.env.SPOTIFY_REDIRECT_URI!,
    scope: scopes,
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state,
  });

  const url = `https://accounts.spotify.com/authorize?${params.toString()}`;
  return NextResponse.json({ url });
}
