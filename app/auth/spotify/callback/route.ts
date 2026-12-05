import { type NextRequest, NextResponse } from 'next/server';
import { redis } from '@/lib/redis';
import { encrypt } from '@/lib/crypto';
import { exchangeCodeForTokens, spotifyGet, type SpotifyUser } from '@/lib/spotify';
import { db } from '@/lib/db';
import { bootstrapTopItems } from '@/lib/spotify-bootstrap';
import { incrementalSync } from '@/lib/sync';
import { hasPlaybackScopes, hasPlaylistScopes } from '@/lib/playback';
import { forgetPlaylists } from '@/lib/spotify-library';
import logger from '@/lib/logger';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// How long the redirect back to the dashboard may wait on first-run setup.
const SETUP_BUDGET_MS = 12_000;

export async function GET(req: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(req.url);
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const errorParam = searchParams.get('error');

  const home = new URL('/', req.url);

  if (errorParam === 'access_denied') {
    home.searchParams.set('spotify', 'denied');
    return NextResponse.redirect(home);
  }

  if (!code || !state) {
    home.searchParams.set('spotify', 'error');
    return NextResponse.redirect(home);
  }

  // Look up PKCE data from Redis. This avoids the cross-origin cookie problem:
  // the user initiated the flow on localhost:3000 but Spotify redirects here
  // (127.0.0.1:3000), so cookies set on localhost are not present.
  const raw = await redis.get(`spotify_pkce:${state}`);
  if (!raw) {
    logger.warn('Spotify callback: PKCE state not found or expired');
    home.searchParams.set('spotify', 'error');
    return NextResponse.redirect(home);
  }

  // `upgrade` was a plain `true` (meaning playback) before playlists existed;
  // a hand-off started just before a deploy may still carry that.
  let pkce: { verifier: string; userId: string; upgrade?: boolean | 'playback' | 'playlists' };
  try {
    pkce = JSON.parse(raw) as typeof pkce;
  } catch {
    home.searchParams.set('spotify', 'error');
    return NextResponse.redirect(home);
  }

  // Delete immediately — one-time use
  await redis.del(`spotify_pkce:${state}`);

  // Exchange code for tokens. Failures here are usually a redirect_uri
  // mismatch on Spotify's side — surface as a clean error redirect
  // instead of a 500 stack trace.
  let tokens;
  try {
    tokens = await exchangeCodeForTokens(
      code,
      pkce.verifier,
      process.env.SPOTIFY_REDIRECT_URI!
    );
  } catch (err) {
    logger.warn(
      { err: String(err), userId: pkce.userId },
      'Spotify callback: token exchange failed'
    );
    home.searchParams.set('spotify', 'token_exchange_failed');
    return NextResponse.redirect(home);
  }

  // Fetch Spotify user profile. A 403 here is the most common cause of
  // OAuth failures: when the Spotify app is in Development Mode (the
  // default for new dev apps), only Spotify accounts on the explicit
  // test-user list can call /me — every other account gets tokens but
  // 403s on every API call. We surface this as a specific error code
  // so the dashboard can render an actionable message instead of a
  // generic "something went wrong."
  let spotifyUser: SpotifyUser;
  try {
    spotifyUser = await spotifyGet<SpotifyUser>('/me', tokens.access_token);
  } catch (err) {
    const msg = String(err);
    const isForbidden = msg.includes('403');
    logger.warn(
      { err: msg, userId: pkce.userId, isForbidden },
      'Spotify callback: /me lookup failed'
    );
    home.searchParams.set(
      'spotify',
      isForbidden ? 'not_authorized_account' : 'profile_fetch_failed'
    );
    return NextResponse.redirect(home);
  }

  const profileImage = spotifyUser.images?.[0]?.url ?? null;

  // Persist encrypted tokens + profile metadata
  await db.spotifyAccount.upsert({
    where: { userId: pkce.userId },
    create: {
      userId: pkce.userId,
      spotifyUserId: spotifyUser.id,
      displayName: spotifyUser.display_name,
      imageUrl: profileImage,
      accessToken: encrypt(tokens.access_token),
      refreshToken: encrypt(tokens.refresh_token),
      expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
      scopes: tokens.scope,
      needsReconnect: false,
      failureCount: 0,
    },
    update: {
      spotifyUserId: spotifyUser.id,
      displayName: spotifyUser.display_name,
      imageUrl: profileImage,
      accessToken: encrypt(tokens.access_token),
      refreshToken: encrypt(tokens.refresh_token),
      expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
      scopes: tokens.scope,
      needsReconnect: false,
      failureCount: 0,
    },
  });

  logger.info({ userId: pkce.userId, spotifyUserId: spotifyUser.id }, 'Spotify connected');

  const appBase = process.env.NEXTAUTH_URL ?? 'http://localhost:3000';

  // What Spotify will share may have changed, so the remembered playlist
  // listing is stale either way.
  await forgetPlaylists(pkce.userId);

  // Someone adding a permission to a connection that was already working:
  // their plays are already syncing, so there is nothing to set up.
  if (pkce.upgrade) {
    const wantedPlaylists = pkce.upgrade === 'playlists';
    const result = wantedPlaylists
      ? hasPlaylistScopes(tokens.scope)
        ? 'playlists_enabled'
        : 'connected'
      : hasPlaybackScopes(tokens.scope)
        ? 'playback_enabled'
        : 'connected';
    return NextResponse.redirect(new URL(`/?spotify=${result}`, appBase));
  }

  // First-run setup, done before the redirect so the dashboard the user
  // lands on already has something in it:
  //   • the first sync (their last ~50 plays), and
  //   • Spotify's own top tracks / artists, which fill the charts until
  //     enough history has accumulated.
  // Both used to be left running after the response, which on Cloud Run
  // means "paused until someone makes another request" — new users sat on
  // a "gathering your plays" screen until the next scheduled sync. The
  // wait is capped; anything unfinished is picked up by the next sync.
  const setup = Promise.allSettled([
    incrementalSync(pkce.userId, false),
    bootstrapTopItems(pkce.userId),
  ]).then((results) => {
    for (const r of results) {
      if (r.status === 'rejected') {
        logger.warn({ userId: pkce.userId, err: String(r.reason) }, 'Spotify connect: setup step failed (non-fatal)');
      }
    }
  });
  await Promise.race([setup, new Promise((r) => setTimeout(r, SETUP_BUDGET_MS))]);

  // Redirect back to the app origin (NEXTAUTH_URL = localhost in dev, real domain in prod).
  // We can't redirect to req.url's origin here because Spotify sent us to 127.0.0.1
  // but the user's session lives on localhost (or the production domain).
  return NextResponse.redirect(new URL('/?spotify=connected', appBase));
}
