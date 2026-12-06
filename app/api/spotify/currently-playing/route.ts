import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { ensureFreshAccess } from '@/lib/spotify-tokens';
import { demoNowPlaying } from '@/lib/demo';
import { hasDeviceScope } from '@/lib/playback';
import { fromSpotify, type NowPlayingResponse, type SpotifyPlayback } from '@/lib/now-playing';
import logger from '@/lib/logger';

export const dynamic = 'force-dynamic';

// What the listener's Spotify account is playing right now, on whichever
// device — polled every few seconds by the page (components/player/
// useSpotifyNow.ts) for the masthead's card and the player bar, so the
// payload is kept small. See lib/now-playing.ts for the shape.

const NOT_PLAYING: NowPlayingResponse = { playing: false };
/** Spotify couldn't be asked; the page keeps showing its last answer. */
const UNKNOWN: NowPlayingResponse = { playing: false, unknown: true };

const answer = (body: NowPlayingResponse) =>
  NextResponse.json(body, { headers: { 'Cache-Control': 'private, no-store' } });

// When Spotify says "slow down" it is not asked again until the time it
// names has passed. Kept per server instance, which is all that is needed to
// stop a tab that polls every five seconds from making things worse.
const holdOff = new Map<string, number>();
let lastWarnedAt = 0;

function warnOccasionally(detail: Record<string, unknown>, message: string) {
  const now = Date.now();
  if (now - lastWarnedAt < 60_000) return;
  lastWarnedAt = now;
  logger.warn(detail, message);
}

export async function GET(): Promise<NextResponse<NowPlayingResponse>> {
  const { session, error } = await requireAuth({ allowDemo: true });
  if (error) return error as NextResponse<NowPlayingResponse>;

  // The demo listener has no Spotify account; what they have on comes from
  // the same generator that writes their history, so the card and the
  // "recently played" stream always agree. It plays on a made-up speaker,
  // which is what lets the demo show how the player follows another device.
  if (session.demo) {
    const current = demoNowPlaying();
    if (!current) return answer(NOT_PLAYING);
    const { track, progressMs } = current;
    return answer({
      playing: true,
      track: {
        id: track.id,
        name: track.n,
        artists: track.a.map((id, i) => ({ id, name: track.an[i] ?? '' })),
        album: { name: track.al, imageUrl: track.img },
        durationMs: track.d,
      },
      progressMs,
      device: { id: null, name: 'Living-room speaker', type: 'Speaker' },
      context: null,
    });
  }

  const until = holdOff.get(session.userId) ?? 0;
  if (until > Date.now()) return answer(UNKNOWN);
  if (until) holdOff.delete(session.userId);

  let access: { accessToken: string; scopes: string };
  try {
    access = await ensureFreshAccess(session.userId);
  } catch {
    // No Spotify connected, or token revoked
    return answer(NOT_PLAYING);
  }

  // "Playback state" says which device is playing as well as what; it needs a
  // permission that only listeners who turned on in-page playback have been
  // asked for. Everyone else gets "currently playing": the same, minus the
  // device.
  const path = hasDeviceScope(access.scopes) ? '/me/player' : '/me/player/currently-playing';

  // Direct fetch (not spotifyGet) — we don't want this to count against the
  // sync rate limiter, and we don't want to retry here: the next poll is
  // seconds away.
  let res: Response;
  try {
    res = await fetch(`https://api.spotify.com/v1${path}`, {
      headers: {
        Authorization: `Bearer ${access.accessToken}`,
        'User-Agent': 'SoundSage/1.0',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(6_000),
    });
  } catch {
    return answer(UNKNOWN);
  }

  // 204 No Content = nothing playing. 202 Accepted = also "nothing useful".
  if (res.status === 204 || res.status === 202) return answer(NOT_PLAYING);

  if (res.status === 429 || res.status >= 500) {
    if (res.status === 429) {
      const wait = Number(res.headers.get('Retry-After'));
      const seconds = Number.isFinite(wait) && wait > 0 ? Math.min(wait, 300) : 15;
      holdOff.set(session.userId, Date.now() + seconds * 1000);
      // A map that only ever grew would be a slow leak.
      if (holdOff.size > 500) {
        const now = Date.now();
        for (const [id, at] of holdOff) if (at <= now) holdOff.delete(id);
      }
    }
    warnOccasionally({ status: res.status, path }, 'now-playing: Spotify could not answer');
    return answer(UNKNOWN);
  }
  if (!res.ok) return answer(NOT_PLAYING);

  let data: SpotifyPlayback;
  try {
    data = (await res.json()) as SpotifyPlayback;
  } catch {
    return answer(NOT_PLAYING);
  }
  return answer(fromSpotify(data));
}
