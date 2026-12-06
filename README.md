# SoundSage

> A personal Spotify listening almanac with an editorial East Asian print aesthetic.
> **Live:** [soundsage.dev](https://soundsage.dev) · **Demo (no sign-in):** [soundsage.dev/demo/start](https://soundsage.dev/demo/start)

SoundSage records what you've been listening to on Spotify and renders the patterns of your days as a five-tab dashboard. The visual language draws from washi paper, sumi ink, vermilion hanko seals, and three-peak kanji-sectioned editorial layouts.

---

## What's here

- **Six tabs**, each with its own colour palette and section motifs:
  - **Listen** (matcha green / pine) — the home page for anyone signed in: a place to put music on. The listener's playlists and Liked Songs, what they were last playing, and shelves of suggestions (see *Listen* below)
  - **Overview** (washi cream / vermilion) — lede with change against the previous period, KPIs, daily/hourly/genre charts, top tracks + artists with artwork, streaks and records
  - **History** (Hokusai blue / gold) — a year calendar (one square per day), a page for any single day, today / yesterday / week views
  - **Patterns** (sakura rose / plum) — weekday-vs-weekend split, time-of-day ratios, seasonal genre shifts, audio-feature mood clusters
  - **Tracks** (kraft paper / torii red) — full track rankings, most-played albums, multiple time windows, recently-added
  - **Artists** (gold leaf / lacquer black) — artist rankings, discovery trail, genres orbited
- **Now playing, wherever it is playing** — one poll of what the listener's Spotify account is playing feeds the masthead's card and the player bar alike, so both always show the same track at the same position and say where it is coming from: this page, or another device (see *Playing on another device* below). Track-end transitions seen in that poll are *promoted* into `ListeningEvent` rows immediately, closing the 30-90s lag in Spotify's `recently-played` indexer
- **The Sage's programme** — the site's own DJ on the Listen page: a running order of short sets drawn from the listener's almanac, each introduced by a line built from their own figures (see *Listen* below)
- **First-login onboarding** — pick how to populate the dashboard:
  1. **Synthetic data engine** (instant, marked as an estimate on the overview, replaced when real data arrives)
  2. **Spotify Extended Streaming History ZIP** (most accurate, requires ~30-day request to Spotify)
  3. **Last.fm scrobble import** — only offered while Last.fm's API accepts the app's key. As of December 2026 it answers every call with "Pro subscription required", so the option hides itself (`lastFmAvailable()`).
- **Apple Music** — history imported from the file Apple provides, on `/sources`; the site works without Spotify once something is imported (see *Other services* below). SoundSage supports two services, Spotify and Apple Music; YouTube Music's import is built but switched off, and listed in [TODO.md](TODO.md)
- **Demo mode** — anonymous visitors hit `/demo/start` and explore a live dashboard: a generated listener whose history is extended every few minutes, with a simulated now-playing. No Google/Spotify account required, and nothing depends on a real user's data.
- **Landing page** for signed-out visitors, with live figures from the demo
- **In-page player** — press play on any track, artist, album or playlist and it plays in a bar docked to the bottom of the window, which stays put as you move between tabs. Everyone (the demo included) hears 30-second previews; listeners with Spotify Premium can opt in to full tracks (see below)
- **Now Playing panel** — a column beside the page while something plays: the sleeve at full size, lyrics (following along line by line with full-track playback), the listener's own history with the song, release details, credits, the artist, and what is queued next. It takes its colour from the sleeve
- **Export** — Settings → Download my history (CSV; `/api/account/export?format=json` for JSON)
- **Genres, portraits and artwork** filled in by resumable enrichment batches (see below)
- **Mobile-responsive** layout — masthead, tabs, charts, and lists all collapse correctly down to ~360px viewports
- **Vermilion 聴 favicon** that ties the brand identity to the in-app hanko stamp

---

## Architecture (current)

| Layer | Choice |
|---|---|
| Framework | Next.js 14 App Router (TypeScript), `output: 'standalone'` for Cloud Run |
| Auth | Auth.js v5 with Google provider, Postgres session strategy |
| Spotify access | Custom PKCE OAuth (Spotify is a linkable data source, not a login provider) |
| Database | Cloud SQL Postgres 15 (Unix socket via Cloud SQL Auth Proxy) |
| ORM | Prisma 5 |
| Cache + sync progress + Last.FM rate-limit | Upstash Redis (`rediss://`, TLS) |
| Periodic sync | Cloud Scheduler `*/15 * * * *` → Cloud Run `/api/tasks/sync-all`, which syncs due accounts, tops up the demo and runs an enrichment batch — all inside the request. (If `CLOUD_TASKS_QUEUE` is set it enqueues one Cloud Task per user instead.) |
| Genres | MusicBrainz (fine-grained, filtered to its own genre vocabulary) with Deezer as a coarse fallback. Spotify no longer returns genres. |
| Hosting | Cloud Run, scale-to-zero, custom domain `soundsage.dev` with managed SSL |
| Errors | Sentry (server + client) |
| Secrets | Google Secret Manager (mounted as env vars on Cloud Run) |
| CI/CD | `gcloud run deploy --source .` direct from local for now; GitHub Actions WIF wired but not always primary |

The repo is a single Next.js app — there is no separate backend service. Earlier scaffolding (`server/` directory referencing BullMQ + Express) is **deprecated** and not used by the deployed app.

---

## Schema (current)

```
User
  id (cuid)              email                onboardingCompletedAt
  name                   image                onboardingChoice    -- 'esh' | 'lastfm' | 'synthetic' | 'skip'
  prefs (json)           timezone             createdAt
  → spotify (1:1)
  → events (many ListeningEvent)
  → topTrackSnaps (many)
  → topArtistSnaps (many)

SpotifyAccount (1:1 with User)
  spotifyUserId          displayName       imageUrl
  accessToken (enc)      refreshToken (enc)
  expiresAt              scopes
  cursor                 lastSyncAt
  failureCount           needsReconnect

ListeningEvent
  userId, trackId, playedAt, msPlayed
  source: 'recently_played' | 'currently_playing' | 'extended_history' | 'lastfm_import' | 'synthetic'
  msPlayed — how long the play lasted; all "listening time" figures sum this (track length only as a fallback)
  @@unique([userId, trackId, playedAt])
  @@index([userId, playedAt(sort: Desc)])

Track          id, name, artistNames[], artistIds[], albumName, albumId, imageUrl, durationMs
Artist         id, name, imageUrl, genres[], genresSynced
TopTrackSnapshot   userId, range ∈ {short_term, medium_term, long_term}, rank, trackId
TopArtistSnapshot  userId, range, rank, artistId
```

The `source` column is the audit trail that makes it safe to ingest real data later: every ESH/Last.fm import deletes synthetic events for that user before persisting its own.

`User.timezone` is reported by the browser (`components/TimezoneSync.tsx` → `POST /api/account/timezone`). Every day boundary, hour-of-day figure and streak is computed in it.

Artists known only by name (history imports carry no artist ids) get a placeholder id of the form `n:<normalised-name>` so the artist charts work immediately; enrichment replaces placeholders with real Spotify ids.

---

## Tests

```bash
npm test            # unit tests (vitest) — pure logic: demo engine, streaks, genres, mood, dates,
                    # the Listen page's mapping, lyrics, suggestions, credits and sleeve colour,
                    # history imports, the Sage's programme, and following another device
npm run test:e2e    # browser tests (Playwright) against the demo; needs docker compose up
```

---

## Local development

```bash
# 1. Boot local Postgres + Redis
docker compose up -d

# 2. Install deps + generate Prisma client
npm install
npx prisma generate

# 3. Run migrations against local DB
npx prisma migrate dev

# 4. Copy .env.example → .env.local and fill in values
#    Required: GOOGLE_CLIENT_ID/SECRET, SPOTIFY_CLIENT_ID/SECRET,
#    NEXTAUTH_SECRET, TOKEN_ENCRYPTION_KEY (openssl rand -base64 32),
#    DATABASE_URL, REDIS_URL, SPOTIFY_REDIRECT_URI=http://127.0.0.1:3000/auth/spotify/callback

# 5. Run dev server
npm run dev
# http://127.0.0.1:3000
```

---

## Operational scripts

Located in `scripts/`. Each runs against a `DATABASE_URL` you set in the shell, typically pointed at a local Cloud SQL Auth Proxy on `localhost:15433` for prod operations.

| Script | What it does |
|---|---|
| `seed-demo.ts [--reset]` | Seeds or tops up the public demo account from the built-in catalogue. Production does this on its own; `--reset` regenerates the whole window. |
| `build-demo-catalog.mjs` | Rebuilds `lib/demo/catalog.json` (the demo's albums, artwork and genres) from Spotify's public catalogue. Only needed to change the demo's taste. |
| `render-brand-assets.mjs` | Re-renders `public/og.png` and the PNG icons. |
| `regen-synthetic.mjs <userId>` | Re-runs the synthetic engine for one user and prints distribution diagnostics (top track share, top artist share, daily variance, hour-of-day histogram) to verify caps are holding. |
| `run-bootstrap.mjs <userId>` | One-off invocation of `bootstrapTopItems()` for diagnosis. |
| `count-snapshots.mjs` | Diagnostic — dumps snapshot row counts and Spotify account state. |
| `test-bootstrap.mjs` | Same as `run-bootstrap` but via the `tsx` subprocess pattern. |

Connect to prod DB:

```bash
# In one terminal
gcloud sql instances describe soundsage-prod --project=soundsage-prod --format='value(connectionName)'
cloud-sql-proxy <CONNECTION_NAME> --port 15433

# In another
DATABASE_URL="postgresql://soundsage:<DB_PASS>@localhost:15433/soundsage" \
  npx tsx scripts/regen-synthetic.mjs <userId>
```

---

## Deploy

```bash
gcloud run deploy soundsage-web --source . --region us-central1 --quiet
```

The Cloud Run service is already configured with all secrets mounted from Secret Manager and a Cloud SQL connection. Each `gcloud run deploy` builds a new container image, runs build-time `next build`, and rolls traffic to the new revision.

---

## Synthetic data engine (v4)

When a user picks "Estimate" in onboarding, `lib/synthetic-history.ts` generates a year of plausible listening events using a layered model:

1. **Daily intensity** — base rate × weekday × seasonal sine × weekly sine × mean-reverting mood walk × gaussian noise × random day-type events (8% quiet, 5% binge, 1% mega-binge), clamped at 75 plays/day
2. **Track lifecycles** — every track in the pool gets a peak day + sigma. Top short-term tracks peak in the last 28 days with tight 8-22 day sigma; long-term tracks peak 1-12 months ago with broad 50-130 day sigma
3. **Per-day track sampling** — for each day, sample N tracks weighted by `amplitude × gaussian_kernel(day - peak_day, sigma)`
4. **Hour-of-day** — 24-bucket fingerprint smoothed with circular gaussian (σ ≈ 1.6h), blended 75% generic / 25% user, three peaks (morning / lunch / evening)
5. **Completion** — 78% near-full, 17% partial, 5% skipped (≥30s)
6. **Caps** — per-track ≤ 4% of total plays, per-artist ≤ 38% (rejection sampling during step 3)
7. **Pool** — top tracks (3 ranges × 50) + songs from a release by each top artist + saved tracks

Hours are sampled on the listener's own clock (their stored timezone) and nothing is generated in the future.

---

## Enrichment (genres, portraits, artwork)

Plays arrive without genres (Spotify removed them from artist objects) and history imports arrive as bare names. `lib/enrichment.ts` fills in the rest in short, resumable batches, most-played first:

1. make sure every played track's artists have a row;
2. resolve placeholder artists from imports to real Spotify ids (one track lookup settles an artist everywhere);
3. look up genres by artist name — `lib/genres`: MusicBrainz tags filtered to its genre vocabulary, Deezer as fallback, with pacing and a cool-down when MusicBrainz pushes back;
4. fetch missing artist portraits and track artwork/durations with the app's own Spotify token.

Batches run **inside requests**, never as detached background work: Cloud Run only gives a container CPU while it is answering a request. The browser loops on `POST /api/enrich` while there is work for the signed-in user (`components/EnrichmentRunner.tsx`), and the 15-minute cron runs a batch for everyone. The same rule is why the ZIP import runs inside the upload request and why connecting Spotify waits for the first sync before redirecting.

---

## In-page player

`components/player/` — `PlayerProvider` (engine + state, mounted in the root layout), `PlayerBar` (the docked bar) and `PlayCover` (the play buttons laid over covers in the lists). Two ways a track gets played:

- **Previews** (default, and the only option in the demo) — a 30-second clip in a plain `<audio>` element. Spotify no longer gives preview clips to apps like this, so `lib/previews.ts` finds them in Deezer's public catalogue (by artist + title, then by the recording's ISRC) with Apple's iTunes Search as a second source; no API keys. Deezer's clip URLs are signed and lapse after ~15 minutes, so Redis remembers *which* Deezer track matched and a fresh URL is fetched when needed. Previews are not recorded as plays.
- **Full tracks** (opt-in, Spotify Premium) — Spotify's Web Playback SDK, loaded on demand from `sdk.scdn.co`; the page becomes a Spotify device called "SoundSage". It needs extra scopes (`streaming`, `user-read-private`, `user-modify-playback-state`, and `user-read-playback-state` for naming devices), which are requested only when the listener chooses "Enable full-track playback" (player bar or Settings) — a plain connect stays read-only. `/api/spotify/player-token` hands the browser the short-lived access token the SDK requires; `/api/spotify/player/play` starts the queue on the page's device. These are real Spotify plays, so they reach the almanac through the normal sync. Anything that stops this working (no Premium, unsupported browser, Spotify unreachable) falls back to previews with a one-line explanation.

The CSP in `next.config.js` allows exactly what this needs: `script-src`/`frame-src` for `sdk.scdn.co`, and `media-src` for the two preview CDNs.

### Playing on another device

The bar is not only for music started here. `components/player/useSpotifyNow.ts` polls `/api/spotify/currently-playing` (every 5 s while something plays, 30 s once it has been quiet for two minutes, and just after a track is due to end), and `PlayerProvider` turns that plus its own state into what the bar is *showing* — exposed as `useNowShowing()`, separate from `usePlayer()`, which stays this page's own player so the play buttons across the site never change because of another device.

- **Which one shows** is `pickView` in `lib/now-playing.ts`: anything audible in this page wins; failing that, what the account is playing elsewhere; failing that, whichever was showing, paused. After playback stops here Spotify can go on reporting it for a moment, so an answer only counts as "elsewhere" if it arrived 3 s after the stop — which is also how this page's own Spotify player is told apart from another device when Spotify doesn't name the device.
- **The position** between polls is worked out from the clock (`positionAt`), allowing for the answer's age, so the scrubber and timed lyrics follow the other device.
- **Saying where**: the bar, the panel and the masthead's card all say "Playing here" or "Playing on <device>". The device's name needs `user-read-playback-state` (then `/me/player` is asked instead of `/me/player/currently-playing`); connections with playback but without it are offered "which device?", and say "another device" meanwhile.
- **Controlling it**: with playback allowed (and Premium), the transport buttons, Space and the scrubber act on the other device through `POST /api/spotify/player/control` (pause, resume, next, previous, seek), shown at once and corrected by Spotify's next answer; "listen here" transfers the session to this page's player. Without it there is one button, "Play here", which starts the same track in the page as a preview.
- **Dismissing it**: closing the bar hides the other device for that spell of listening; the masthead's card still shows it and brings the bar back when pressed.
- **Spotify's DJ** cannot be embedded: its "playlist" (`spotify:playlist:37i9dQZF1EYkqdzj48dyYq`) answers 404 to a request for its tracks, and by developers' accounts asking Spotify to play it stops playback rather than starting the DJ (not tried from here, for that reason). What the API does report is that the DJ is what's playing, so it is named as the source ("from Spotify DJ"), and the moments when it talks between songs — playing, with no track — keep the previous song up instead of blanking the bar.
- A pause is no longer treated as the end of a play (`followPlay`), so a track paused and resumed is recorded once, dated to when it was last heard.
- When Spotify says 429, the route stops asking until the time it names and tells the page "unknown", which keeps the last answer on screen rather than flashing "nothing playing".

### Now Playing panel

`components/player/NowPlayingPanel.tsx`, opened from the bar (and automatically with the first play of a visit, where it has room). From 1366px up it docks: `<html data-panel="on">` gives `body` a right padding of `--panel-width`, so the page — masthead included — simply becomes narrower, never narrower than the 1024px the desktop layout needs. Below that it is a sheet over the page; on phones it also carries the scrubber and "previous" button the bar has no room for. Each card fetches its own data, keyed by track:

| Card | Route | Source |
|---|---|---|
| Lyrics | `/api/player/lyrics` | [LRCLIB](https://lrclib.net) (`lib/lyrics.ts`), an open lyrics database: no key. Timed lyrics are parsed from LRC (`lib/lyrics-parse.ts`) and only trusted when the entry's length matches the track's to within 3 s. They follow playback in full-track mode; a 30-second preview starts mid-song, so there they are shown as plain text |
| In your almanac | `/api/player/info` | The listener's own events: plays, rank, first / last heard, busiest month (`lib/track-info.ts`) |
| About the song | `/api/player/info` | Spotify's catalogue, app token: release date, position on the record, ℗ line. Cached 30 days |
| Credits | `/api/player/credits` | MusicBrainz, by the recording's ISRC (`lib/credits.ts`): two paced requests per new track, cached 30 days. Coverage is uneven, so "nothing" is normal and the card then lists only the artists |
| About the artist, Next up | `/api/player/info`, player state | — |

The panel's colour comes from the artwork: `useArtworkTint` draws the smallest rendition onto a canvas (Spotify's image CDN allows cross-origin reads) and `lib/artwork-tint.ts` finds the hue that carries the most colour — not the average, which would be a mud that appears nowhere on the sleeve. The result is set as `--np-*` custom properties, registered with `@property` so one sleeve's colour fades into the next.

## Listen

`/` for anyone with a session (`app/page.tsx` → `components/listen/ListenHome.tsx`); the almanac's overview moved to `/overview`. Top to bottom: the Sage's programme, then shelves of cards — recent plays, playlists, suggestions, and the month's most-played.

**The Sage's programme** (`lib/programme.ts`, `components/listen/Programme.tsx`). Spotify's DJ can't be brought into the site (see *Playing on another device*), so the Listen page has one of its own, made from what no other DJ has: the listener's almanac. A programme is up to six sets of up to five songs, set out like a printed running order, each with a heading and a note in the listener's own figures ("You wore these out and then left them alone. "Have a Cigar" had 24 plays; you last heard it in December 2025."). Pressing play runs them end to end; any set or song can be started alone; the Now Playing panel introduces the set that is on.

- *Eight kinds of set*, one query each, all at once: what they play at this time of day, the last four weeks' most played, this week a year ago, the top of an earlier month, one favourite artist, songs played often and then dropped, barely-played songs by much-played artists, and songs first heard in the last month. A kind that can't muster three songs is left out; fewer than two sets and there is no programme.
- *The running order and the dealing* are pure and unit-tested (`lib/programme-core.ts`): no song twice in a programme (a remaster counts as the same song), no artist more than twice in a set unless the set is about that artist, and each note is written after the dealing so it only ever names a song that is in its set.
- *Editions*: everything is seeded by listener, date and edition, so the day's first programme is the same each time it is opened, and "Another programme" gives a different shape — the two look-backs take turns, as do the two closers, with a different artist and month. Cached for half an hour per part of the day.
- Nothing is asked of Spotify or anyone else, so it is quick, and works the same in the demo.

**Playlists** (`lib/spotify-library.ts`, pages under `/playlists`). Read-only, with two of Spotify's rules built in:

- They need `playlist-read-private` (plus `playlist-read-collaborative`), which is now part of every connect. Connections made earlier lack it: those listeners get Liked Songs (`user-library-read`, which they have) and a "Show my playlists" prompt that re-runs the connect flow.
- Spotify only returns the *tracks* of playlists the listener made or co-edits. Followed playlists are listed, marked "Opens in Spotify".

Responses are mapped in `lib/library-map.ts`, which reads both of Spotify's spellings (the 2026 API renamed a playlist's `tracks` to `items` and each entry's `track` to `item`). Every track that passes through is upserted into the shared `tracks` table so previews, lyrics and the panel work for music the listener hasn't played; nothing about *who* has it in a playlist is stored. The demo's playlists are generated from its catalogue (`lib/demo/playlists.ts`).

**Suggestions** (`lib/recommendations.ts`). Spotify's recommendation and related-artist endpoints are closed to apps like this one, so:

- *From the almanac* (fast, three queries): what the listener tends to play at this hour, old favourites gone quiet, albums once played through. Picked from the top candidates with a per-day seed, so a shelf holds steady through the day and changes tomorrow.
- *From the catalogues* (a few seconds the first time each day, then cached 12 h): albums by their top artists that they have never played (Spotify's catalogue, app token), and "Because you listen to X" — artists near a favourite, minus anyone already in their history, matched back to Spotify by artist search so every suggestion is an ordinary playable track. "Near" comes from `lib/similar-artists.ts`: Deezer's related artists when Deezer answers, otherwise ListenBrainz's similar artists (found by the artist's MusicBrainz id, which is looked up once and remembered). The fallback matters in production: Deezer rations requests per IP address, and from Cloud Run's shared addresses it answers almost nothing — which is also why previews there come from Apple.

Only artist names are ever sent to a catalogue; none is told whose listening prompted the question.

## Other services (Apple Music)

SoundSage supports two services: Spotify, live, and Apple Music, whose history can be imported on `/sources`. Someone who has imported history can use the whole site without a Spotify connection (`hasAnyPlays` in `lib/import-plays.ts` is the other half of every page's "is there anything to show" check).

What each service allows decided the shape of this (checked December 2026):

| Service | Listening history | What is built |
|---|---|---|
| **Apple Music** | Apple's privacy export has every play, to the second. The API's "recently played" has no timestamps, has been dropping plays since August 2026, and needs a paid Apple Developer membership. | Import of `Apple Music Play Activity.csv` and/or `Apple Music - Play History Daily Tracks.csv`. Offered. |
| **YouTube Music** | No API at all. Google Takeout's `watch-history.json` lists every play (and every YouTube video). The Data Portability API could fetch it, but its scope is "restricted" (security assessment) — not practical here. | Import of `watch-history.json`: built and tested, **switched off**. `OFFERED_IMPORTS` in `lib/imports/types.ts` is the switch; [TODO.md](TODO.md) has what bringing it back involves. Plays imported while it was on stay labelled, matched and removable. |
| **SoundCloud** | The API has only the last 25 plays, without timestamps; registering an app needs an Artist Pro subscription; and the API terms forbid a player that mixes SoundCloud streams with other services' content. | Nothing. |

How an import works (YouTube Music's details are kept here because its code is):

1. **Read in the browser** (`components/sources/useImporter.ts`, parsers in `lib/imports/`). The file is streamed through a chunked CSV / JSON reader, so a 300 MB Takeout doesn't need 300 MB of memory, and the non-music part of someone's YouTube history never leaves their machine. Apple's columns are found by name from the names they have gone by; YouTube's "Watched …" wrapper is recognised in known languages and otherwise inferred from the file.
2. **Sent as plays** to `POST /api/import/plays`, a thousand at a time. Each track gets a provisional id — an *alias*: `yt:<video id>` or `am:<hash of artist, title, album>` — with a provisional row in `tracks`, so the plays are in the charts at once, by name.
3. **Identified in the background** (phase M of `lib/enrichment.ts`): each alias is looked up among catalogue tracks already on file, then by Spotify search with the app token; `lib/imports/match.ts` decides whether a result is the same song, and prefers "no match" to a wrong one. On a match the plays move to the catalogue track (so the same song played on two services is one row in the charts) and `track_aliases` remembers the answer — which is also what makes re-importing a file add nothing.

Plays keep their origin in `listening_events.source` (`apple_music_export`, `youtube_music_takeout`), shown in the history lists and the CSV export, and `DELETE /api/import/plays?service=…` takes an import back.

Not built, and why: live connections. Apple Music (MusicKit: library, playback for subscribers) needs the site owner's Apple Developer membership and key, and is the next step for Apple Music in [TODO.md](TODO.md). YouTube (playlists and likes via the Data API, playback as an embedded video) would need the API enabled and Google's verification of the `youtube.readonly` scope for public use.

## Demo mode internals

- `/demo/start` — sets `soundsage_demo=1` cookie (HttpOnly, SameSite=Lax, Secure, 30d) and redirects to `/`
- `/demo/exit` — deletes the cookie and redirects to `/`
- `lib/auth.ts` wraps NextAuth's `auth()` — when the demo cookie is present, returns a synthetic session pointing at `DEMO_USER_ID = 'demo-public-2026'`. `/api/auth/session` answers with the same session so client components agree with the server.
- `lib/demo/engine.ts` is a deterministic generator: given a calendar day it returns that day's plays for the demo listener. `lib/demo/index.ts` asks it for everything since the newest stored play and inserts the result (`ensureDemo()`), pruning plays older than ~18 months. It runs from the cron, on demo requests (throttled) and when the demo's now-playing widget sees a track end — so the demo never goes stale and never depends on a real account.
- `lib/demo/catalog.json` is the static catalogue (97 artists, ~1,400 tracks with artwork and curated genres) the generator draws from
- `requireAuth({ allowDemo: true })` opts read endpoints into demo support; the default rejects demo with 403
- The vermilion banner is server-rendered when `session.demo === true`
- **Important**: the demo banner's "Sign in to track your own" link uses a plain `<a>` rather than `next/link` because `<Link>` automatically prefetches its destination on render, which would silently fire `/demo/exit` and clear the cookie ~270ms after the page loaded.

---

## Documentation index

| Doc | Purpose |
|---|---|
| [TODO.md](TODO.md) | Features planned but not on the site: YouTube Music (import built, switched off) and a live Apple Music connection. |
| [SoundSage_Dev_Handoff.md](SoundSage_Dev_Handoff.md) | Original spec — design tokens, components, schema, API contracts, type system. Most still accurate; some sections superseded by post-launch additions described here. |
| [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) | Original phased plan (Phases 1-7). All phases complete. |
| [PHASES.md](PHASES.md) | Detailed work breakdowns per phase. Historical reference. |
| [LAUNCH_RUNBOOK.md](LAUNCH_RUNBOOK.md) | Stage-by-stage ops checklist for first deploy. Stages 0-10 complete. |
| [PHASE_7_LAUNCH.md](PHASE_7_LAUNCH.md) | Phase 7 launch instructions. Live at soundsage.dev. |
