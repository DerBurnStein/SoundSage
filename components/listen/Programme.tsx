// SoundSage — the Sage's programme (Listen page)
//
// The site's own DJ: a running order of short sets drawn from the listener's
// almanac, set out like the programme printed for a concert — each set with
// its heading, a note on why it is there, and its songs. "Start the
// programme" plays it from the top; any set or song can be started on its
// own, and the rest follows on from there. While it plays, the set that is
// on is marked here and introduced in the Now Playing panel.
//
// How it is drawn up is in lib/programme.ts. "Another programme" asks for
// the next edition: different sets, in a different order.

'use client';

import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Artwork, Caps } from '../primitives';
import { formatDuration, type PlaySource, type PlayerTrack } from '@/lib/playback';
import { MAX_EDITION, setAt, setBoundaries, type Programme } from '@/lib/programme-core';
import { usePlayer } from '../player/PlayerProvider';
import { PauseIcon, PlayIcon, Spinner } from '../player/PlayCover';
import { ShelfSkeleton } from './Shelf';

const KICKER = '番 · The Sage’s programme';
const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];

// Which edition is on the page. Kept outside the component because pages in
// this app are rebuilt whenever the router refreshes, and a listener who
// asked for another programme shouldn't be handed the first one back — nor
// after reloading the page, which is what the browser's session storage is
// for.
const EDITION_KEY = 'soundsage:programme-edition';
let chosenEdition: number | null = null;

function currentEdition(): number {
  if (chosenEdition !== null) return chosenEdition;
  if (typeof window === 'undefined') return 0;
  let stored = 0;
  try {
    stored = Number(window.sessionStorage.getItem(EDITION_KEY) ?? 0);
  } catch {
    // private mode: the choice just lasts as long as the page does
  }
  chosenEdition = Number.isInteger(stored) && stored >= 0 && stored <= MAX_EDITION ? stored : 0;
  return chosenEdition;
}

function chooseEdition(edition: number): void {
  chosenEdition = edition;
  try {
    window.sessionStorage.setItem(EDITION_KEY, String(edition));
  } catch {
    // see above
  }
}

function useProgramme(edition: number) {
  return useQuery<Programme | null>({
    queryKey: ['listen-programme', edition],
    queryFn: async () => {
      const r = await fetch(`/api/listen/programme?edition=${edition}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      return ((await r.json()) as { programme: Programme | null }).programme;
    },
    // The server keeps a programme for half an hour; no need to ask again
    // while someone browses.
    staleTime: 10 * 60_000,
    retry: false,
    // "Another programme" keeps the old one up until the new one arrives.
    placeholderData: keepPreviousData,
  });
}

export function ProgrammeSection() {
  const [edition, setEditionState] = useState(currentEdition);
  const { data: programme, isLoading, isFetching, isError } = useProgramme(edition);
  const player = usePlayer();

  const sets = programme?.sets;
  const all = useMemo<PlayerTrack[]>(() => (sets ?? []).flatMap((s) => s.tracks), [sets]);
  const bounds = useMemo(() => setBoundaries(sets ?? []), [sets]);
  const source = useMemo<PlaySource>(
    () => ({
      label: 'The Sage’s programme',
      href: '/#programme',
      sets: (sets ?? []).map((s, i) => ({ title: s.title, note: s.note, ...bounds[i]! })),
    }),
    [sets, bounds]
  );

  if (isLoading) return <ShelfSkeleton kicker={KICKER} title="Drawing up a programme…" count={6} />;
  // Not enough in the almanac yet, or the lookup failed: the page simply
  // goes without. (Suggestions further down say what is needed.)
  if (isError || !programme || !sets || sets.length === 0) return null;

  // One key per programme, so the page knows when it is the one playing.
  const key = `programme:${programme.date}:${programme.edition}`;
  const loaded = player.open && player.collectionKey === key;
  const playing = loaded && player.status === 'playing';
  const busy = loaded && player.status === 'loading';
  const onSet = loaded ? setAt(bounds, player.index) : -1;

  const startAt = (index: number) => player.playQueue(all, index, key, source);
  const pressMain = () => (loaded ? player.toggle() : startAt(0));
  const another = () => {
    const next = (edition + 1) % (MAX_EDITION + 1);
    chooseEdition(next);
    setEditionState(next);
  };

  const totalMs = all.reduce((sum, t) => sum + (t.durationMs ?? 0), 0);
  const timed = all.every((t) => (t.durationMs ?? 0) > 0);

  return (
    <section className="shelf programme" id="programme" aria-label="The Sage’s programme">
      <div className="shelf-inner">
        <div className="shelf-head">
          <div className="shelf-head-text">
            <Caps>{KICKER}</Caps>
            <h2 className="shelf-title">
              {programme.heading}, in {NUMBERS[sets.length] ?? sets.length} sets
            </h2>
            <p className="shelf-blurb">
              A running order drawn from your own almanac, with a word on why each set is there.{' '}
              {all.length} songs{timed ? `, about ${formatDuration(totalMs)}` : ''}.
            </p>
          </div>
          <div className="shelf-tools programme-tools">
            <button type="button" className="button-primary" onClick={pressMain} aria-pressed={playing}>
              {busy ? <Spinner size={13} /> : playing ? <PauseIcon size={13} /> : <PlayIcon size={13} />}
              {loaded ? (playing ? 'Pause the programme' : 'Carry on') : 'Start the programme'}
            </button>
            <button type="button" className="button-secondary" onClick={another} disabled={isFetching}>
              {isFetching ? 'Drawing one up…' : 'Another programme'}
            </button>
          </div>
        </div>

        <ol className="programme-sets" data-updating={isFetching ? 'true' : undefined}>
          {sets.map((set, i) => {
            const from = bounds[i]!.from;
            const setMs = set.tracks.reduce((sum, t) => sum + (t.durationMs ?? 0), 0);
            const setTimed = set.tracks.every((t) => (t.durationMs ?? 0) > 0);
            const here = onSet === i;
            return (
              <li key={set.id} className="programme-set" data-active={here ? 'true' : undefined} aria-label={`Set ${i + 1}: ${set.title}`}>
                <div className="programme-set-head">
                  <span>Set {i + 1}</span>
                  <span>
                    {set.tracks.length} songs{setTimed ? ` · ${formatDuration(setMs)}` : ''}
                  </span>
                </div>
                <div className="programme-set-title-row">
                  <h3 className="programme-set-title">{set.title}</h3>
                  <button
                    type="button"
                    className="programme-set-play"
                    onClick={() => (here ? player.toggle() : startAt(from))}
                    aria-label={here && playing ? `Pause set ${i + 1}: ${set.title}` : `Play set ${i + 1}: ${set.title}`}
                    title={here && playing ? 'Pause' : 'Play from this set'}
                  >
                    {here && busy ? <Spinner size={12} /> : here && playing ? <PauseIcon size={12} /> : <PlayIcon size={12} />}
                  </button>
                </div>
                <p className="programme-set-note">{set.note}</p>
                <ol className="programme-tracks">
                  {set.tracks.map((track, j) => {
                    const at = from + j;
                    const current = loaded && player.index === at;
                    return (
                      <li key={`${track.id}:${at}`}>
                        <button
                          type="button"
                          className="programme-track"
                          data-active={current ? 'true' : undefined}
                          onClick={() => (current ? player.toggle() : startAt(at))}
                          aria-label={
                            current && playing ? `Pause ${track.name} by ${track.artist}` : `Play ${track.name} by ${track.artist}`
                          }
                        >
                          <Artwork src={track.imageUrl} size={30} fallback="曲" />
                          <span className="programme-track-text">
                            <span className="programme-track-title">{track.name}</span>
                            <span className="programme-track-artist">{track.artist}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
