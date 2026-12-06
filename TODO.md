# TODO

Features that are planned but not on the site. SoundSage currently supports two services: **Spotify** (live) and **Apple Music** (history import).

## YouTube Music

**State:** the history import is built and tested, and switched off. It was released on 5 December 2026 (commit `93cfb19`) and withdrawn in the release after, so that the site supports Spotify and Apple Music only.

**What exists:** reading Google Takeout's `watch-history.json` in the browser (`lib/imports/youtube-music.ts`, with unit tests in `tests/unit/imports.test.ts`), filing plays under `yt:<video id>` aliases, and matching them to catalogue tracks in the background (phase M of `lib/enrichment.ts`). Anything imported while it was on is still labelled, matched and removable.

**To switch the import back on:**

1. Add `'youtube_music'` to `OFFERED_IMPORTS` in `lib/imports/types.ts`. The Sources page then shows its card (the wording is kept in `IMPORT_CARDS` in `components/sources/SourcesManager.tsx`) and `POST /api/import/plays` accepts it.
2. Put YouTube Music back into the wording that names the services: `app/sources/page.tsx`, `app/privacy/page.tsx` (two places, including what Google's file contains), `app/terms/page.tsx`, `components/Landing.tsx`, `components/EmptyState.tsx`, `components/SettingsButton.tsx` and the README. Commit `93cfb19` has the original text.
3. Update the two "sources" tests in `tests/e2e/dashboard.spec.ts` and the "which imports are offered" test in `tests/unit/imports.test.ts`.
4. Try it with a real Takeout file. Only synthetic files modelled on the documented format have been through it.

**What fuller support would take** (checked December 2026):

| Wanted | What YouTube allows |
|---|---|
| Plays as they happen | Nothing. There is no YouTube Music API, and the YouTube Data API does not expose watch history. The import is the only route, so the history goes stale until the next import. |
| Fetching the export automatically | Google's Data Portability API can, but its YouTube activity permission is in the "restricted" class, which needs a heavy verification process. |
| Playlists and likes | The YouTube Data API has them; public use needs Google to verify the app for `youtube.readonly`. |
| Playing in the page | Only as a visible embedded video at least 200×200 pixels. No audio-only or background playback, so it cannot sit behind the player bar. |
| Looking tracks up | Search is capped at about 100 calls a day, which is why imported tracks are matched against Spotify's catalogue instead. |

## Apple Music: live connection

**State:** not started. History import from Apple's privacy export is live.

**Needs first:** a paid Apple Developer Program membership and a MusicKit key (team id, key id, private key) from the site owner.

**What it would add:** the listener's Apple Music playlists and library on the Listen page, and full-track playback for Apple Music subscribers through MusicKit JS.

**What it would not add:** an accurate live history. Apple's "recently played" list has no play times or durations, so plays could only be dated to the nearest check, and since August 2026 it has intermittently left out plays from the listener's own library. The export file stays the accurate source.
