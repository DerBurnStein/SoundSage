// SoundSage — in-page player (docked bar)
// The strip along the bottom of the window: what's on, transport controls, a
// scrubber and volume, and the button that opens the Now Playing panel. It
// appears once something has been played here — or when the listener's
// Spotify is playing on another device, which it then follows, saying which
// device and offering to play it here instead. All of the behaviour lives in
// PlayerProvider; this only draws it.

'use client';

import { useEffect, useRef, useState } from 'react';
import { Artwork, Mono, SpotifyLink } from '../primitives';
import { formatClock } from '@/lib/playback';
import { deviceKind, whereLabel, type DeviceKind } from '@/lib/now-playing';
import { useNowShowing, usePlayer, usePlayerPosition, type Showing } from './PlayerProvider';
import { PlayIcon, PauseIcon, Spinner } from './PlayCover';

/** "Playing here", "Paused on Kitchen speaker", "Spotify DJ is talking". */
export function placeLine(showing: Pick<Showing, 'where' | 'status' | 'device' | 'djTalking'>): string {
  if (showing.djTalking) return 'Spotify DJ is talking';
  return whereLabel(showing.where, showing.status === 'playing' || showing.status === 'loading', showing.device);
}

export function PlayerBar() {
  const player = usePlayer();
  const showing = useNowShowing();
  const barRef = useRef<HTMLDivElement>(null);
  const [offerOpen, setOfferOpen] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const up = showing !== null;

  // The page pads its bottom by the bar's height so the footer isn't hidden
  // behind it. The height varies (notice strip, phone layout), so measure.
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty('--player-height', `${bar.offsetHeight}px`);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [up]);

  if (!showing) return null;
  const { track, status, mode, where } = showing;
  const elsewhere = where === 'elsewhere';
  const playing = status === 'playing';
  const busy = status === 'loading';

  const modeLabel = mode === 'spotify' ? 'Full track' : '30-second preview';
  const canOffer = !elsewhere && player.fullPlayback === 'offer' && mode === 'preview';
  const place = placeLine(showing);

  // Sends the listener to Spotify's consent screen: for full tracks, or for
  // the one extra permission that lets Spotify name the device.
  const askSpotify = async () => {
    setEnabling(true);
    await player.enableFullPlayback();
    setEnabling(false);
  };

  return (
    <div ref={barRef} className="player-bar" data-where={where} role="region" aria-label="Player">
      {/* One line of explanation when something didn't go to plan. */}
      {player.notice && (
        <div className="player-strip" role="status">
          <span>{player.notice}</span>
          <button type="button" className="player-strip-x" onClick={player.dismissNotice} aria-label="Dismiss">
            <CloseIcon size={10} />
          </button>
        </div>
      )}

      {/* The invitation to turn on full-track playback. */}
      {canOffer && offerOpen && (
        <div className="player-strip player-offer">
          <span>
            With Spotify Premium, whole tracks can play right here. Spotify will ask you to let
            SoundSage play music on this page; it still can’t touch your library or playlists.
          </span>
          <span className="player-offer-actions">
            <button type="button" className="player-offer-yes" disabled={enabling} onClick={() => void askSpotify()}>
              {enabling ? 'Opening Spotify…' : 'Enable full tracks'}
            </button>
            <button type="button" className="player-offer-no" onClick={() => setOfferOpen(false)}>
              Not now
            </button>
          </span>
        </div>
      )}

      <ProgressLine />

      <div className="player-main">
        {/* What's on */}
        <div className="player-track">
          {/* The sleeve opens the Now Playing panel. Keyboard users have the
              labelled button on the right for the same thing, so this one
              stays out of the tab order. */}
          <button
            type="button"
            className="player-art-btn"
            onClick={() => player.setPanelOpen(!player.panelOpen)}
            tabIndex={-1}
            aria-hidden="true"
            title={player.panelOpen ? 'Hide Now Playing' : 'Show Now Playing'}
          >
            <Artwork src={track.imageUrl} size={44} fallback="曲" />
          </button>
          <div className="player-track-text">
            <div className="player-title" title={`${track.name} — ${track.artist}`}>
              <SpotifyLink kind="track" id={track.id} label={track.name}>
                {track.name}
              </SpotifyLink>
            </div>
            <div className="player-artist">{track.artist}</div>
            <div className="player-phone-mode">
              {place}
              {elsewhere
                ? ''
                : ` · ${modeLabel}${mode === 'spotify' ? '' : player.attribution ? ` · ${player.attribution.label}` : ''}`}
            </div>
          </div>
        </div>

        {/* Transport. Music on another device that can't be steered from
            here gets one button instead: play it in this page. */}
        <div className="player-controls">
          {showing.canControl ? (
            <>
              <button
                type="button"
                className="player-btn player-btn-prev"
                onClick={showing.prev}
                disabled={!showing.hasPrev}
                aria-label="Previous track"
                title="Previous"
              >
                <SkipIcon back />
              </button>
              <button
                type="button"
                className="player-btn player-btn-main"
                onClick={showing.toggle}
                aria-label={playing ? 'Pause' : 'Play'}
                title={playing ? 'Pause (Space)' : 'Play (Space)'}
              >
                {busy ? <Spinner size={18} /> : playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
              </button>
              <button
                type="button"
                className="player-btn"
                onClick={showing.next}
                disabled={!showing.hasNext}
                aria-label="Next track"
                title="Next"
              >
                <SkipIcon />
              </button>
            </>
          ) : (
            <button
              type="button"
              className="player-here-btn"
              onClick={showing.bringHere}
              title="Play this track in the page"
            >
              <PlayIcon size={12} />
              Play here
            </button>
          )}
        </div>

        {/* Scrubber */}
        <Scrubber />

        {/* Where it is playing, volume, close */}
        <div className="player-side">
          <div className="player-mode">
            <span className="player-mode-label" data-mode={mode} data-where={where}>
              {elsewhere && <DeviceGlyph kind={deviceKind(showing.device?.type)} />}
              <span className="player-mode-text">{place}</span>
            </span>
            <span className="player-mode-sub">
              {elsewhere ? (
                <>
                  outside SoundSage
                  {showing.canControl && (
                    <>
                      {' · '}
                      <button
                        type="button"
                        className="player-link"
                        onClick={showing.bringHere}
                        title="Move the music to this page"
                      >
                        listen here
                      </button>
                    </>
                  )}
                  {showing.hasOwnQueue && (
                    <>
                      {' · '}
                      <button
                        type="button"
                        className="player-link"
                        onClick={showing.backToQueue}
                        title="Go back to what you had queued here"
                      >
                        your queue
                      </button>
                    </>
                  )}
                  {showing.canNameDevice && (
                    <>
                      {' · '}
                      <button
                        type="button"
                        className="player-link"
                        onClick={() => void askSpotify()}
                        disabled={enabling}
                        title="With one more permission, Spotify will say which device is playing"
                      >
                        which device?
                      </button>
                    </>
                  )}
                </>
              ) : (
                <>
                  {modeLabel}
                  {mode === 'spotify' ? (
                    ' via Spotify'
                  ) : player.attribution ? (
                    <>
                      {' '}
                      {player.attribution.href ? (
                        <a
                          href={player.attribution.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="quiet-link"
                          title={`Open this track on ${player.attribution.label}`}
                        >
                          via {player.attribution.label}
                        </a>
                      ) : (
                        <>via {player.attribution.label}</>
                      )}
                    </>
                  ) : null}
                  {canOffer && !offerOpen && (
                    <>
                      {' · '}
                      <button type="button" className="player-link" onClick={() => setOfferOpen(true)}>
                        hear it in full
                      </button>
                    </>
                  )}
                </>
              )}
            </span>
          </div>
          {/* The other device has its own volume; this page's slider wouldn't move it. */}
          {!elsewhere && <Volume />}
          <button
            type="button"
            className="player-btn player-btn-panel"
            onClick={() => player.setPanelOpen(!player.panelOpen)}
            aria-label="Now Playing panel"
            aria-pressed={player.panelOpen}
            title={player.panelOpen ? 'Hide Now Playing' : 'Show Now Playing: lyrics and song details'}
          >
            <PanelIcon />
          </button>
          <button
            type="button"
            className="player-btn player-btn-close"
            onClick={showing.close}
            aria-label={elsewhere ? 'Hide player' : 'Close player'}
            title={elsewhere ? 'Stop showing what your other device is playing' : 'Close player'}
          >
            <CloseIcon />
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Progress ───────────────────────────────────────────────────────────────

/** The times and the draggable scrubber (tablet and up; phones get it in the panel). */
export function Scrubber() {
  const showing = useNowShowing();
  const position = usePlayerPosition();
  const durationMs = showing?.durationMs ?? 0;
  // While the thumb is being dragged, show where it is rather than where
  // playback is; the seek happens once, on release.
  const [dragging, setDragging] = useState<number | null>(null);
  // On release the thumb stays where it was let go until playback reports
  // from the new position — otherwise it would dart back to the old one for
  // a frame, and a second key press would be measured from there.
  const [held, setHeld] = useState<number | null>(null);
  const epoch = showing?.positionEpoch;
  useEffect(() => setHeld(null), [epoch]);
  const shown = Math.min(dragging ?? held ?? position, durationMs || 0);
  const commit = () => {
    if (dragging == null) return;
    setHeld(dragging);
    showing?.seek(dragging);
    setDragging(null);
  };
  const pct = durationMs > 0 ? (shown / durationMs) * 100 : 0;
  // Music on another device can be watched from here, but only moved by a
  // listener who has allowed playback control.
  const fixed = durationMs <= 0 || !showing || showing.status === 'idle' || !showing.canControl;

  return (
    <div className="player-scrub">
      <Mono className="player-time">{formatClock(shown)}</Mono>
      <input
        type="range"
        className="player-range"
        min={0}
        max={Math.max(durationMs, 1)}
        step={250}
        value={shown}
        disabled={fixed}
        data-watching={showing && !showing.canControl ? 'true' : undefined}
        onChange={(e) => setDragging(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        aria-label="Position in track"
        aria-valuetext={`${formatClock(shown)} of ${formatClock(durationMs)}`}
        style={{ '--fill': `${pct}%` } as React.CSSProperties}
      />
      <Mono className="player-time">{formatClock(durationMs)}</Mono>
    </div>
  );
}

/** A hairline of progress along the bar's top edge — the phone layout's stand-in for the scrubber. */
function ProgressLine() {
  const showing = useNowShowing();
  const position = usePlayerPosition();
  const durationMs = showing?.durationMs ?? 0;
  const pct = durationMs > 0 ? Math.min(100, (position / durationMs) * 100) : 0;
  return (
    <div className="player-line" aria-hidden="true">
      <div style={{ width: `${pct}%` }} />
    </div>
  );
}

function Volume() {
  const { volume, setVolume } = usePlayer();
  const lastAudible = useRef(0.8);
  if (volume > 0) lastAudible.current = volume;
  return (
    <div className="player-volume">
      <button
        type="button"
        className="player-btn"
        onClick={() => setVolume(volume > 0 ? 0 : lastAudible.current)}
        aria-label={volume > 0 ? 'Mute' : 'Unmute'}
        title={volume > 0 ? 'Mute' : 'Unmute'}
      >
        <VolumeIcon muted={volume === 0} />
      </button>
      <input
        type="range"
        className="player-range"
        min={0}
        max={1}
        step={0.05}
        value={volume}
        onChange={(e) => setVolume(Number(e.target.value))}
        aria-label="Volume"
        aria-valuetext={`${Math.round(volume * 100)}%`}
        style={{ '--fill': `${volume * 100}%` } as React.CSSProperties}
      />
    </div>
  );
}

// ─── Icons ──────────────────────────────────────────────────────────────────

export function SkipIcon({ back }: { back?: boolean }) {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
      style={back ? { transform: 'scaleX(-1)' } : undefined}
    >
      <path d="M2.4 2.6v10.8a.5.5 0 0 0 .78.42L10.6 8.9v4.5a.9.9 0 0 0 1.8 0V2.6a.9.9 0 0 0-1.8 0v4.5L3.18 2.18a.5.5 0 0 0-.78.42Z" />
    </svg>
  );
}

export function CloseIcon({ size = 12 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M2 2l8 8M10 2l-8 8" />
    </svg>
  );
}

/** A small picture of the kind of device the music is on. */
export function DeviceGlyph({ kind, size = 11 }: { kind: DeviceKind; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 12 12',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    className: 'device-glyph',
  };
  switch (kind) {
    case 'phone':
      return (
        <svg {...common}>
          <rect x="3.3" y="1" width="5.4" height="10" rx="1" />
          <path d="M5.4 9.2h1.2" />
        </svg>
      );
    case 'computer':
      return (
        <svg {...common}>
          <rect x="1.8" y="2.2" width="8.4" height="5.6" rx="0.6" />
          <path d="M0.9 10h10.2" />
        </svg>
      );
    case 'tv':
      return (
        <svg {...common}>
          <rect x="1" y="2" width="10" height="6.6" rx="0.6" />
          <path d="M4 10.6h4" />
        </svg>
      );
    case 'car':
      return (
        <svg {...common}>
          <path d="M1.4 8.4V6.6l1.2-3h6.8l1.2 3v1.8Z" />
          <path d="M2.6 8.4v1.2M9.4 8.4v1.2M1.6 6.4h8.8" />
        </svg>
      );
    default:
      // A speaker — also what "some other device" is most likely to be.
      return (
        <svg {...common}>
          <rect x="2.8" y="1" width="6.4" height="10" rx="1" />
          <circle cx="6" cy="7.4" r="1.7" />
          <path d="M6 3.4h.01" />
        </svg>
      );
  }
}

/** A page with a column down its right side. */
function PanelIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="1.7" y="2.7" width="12.6" height="10.6" rx="1" />
      <path d="M10 2.7v10.6" />
      <path d="M11.6 5.6h1.2M11.6 7.6h1.2" strokeLinecap="round" />
    </svg>
  );
}

function VolumeIcon({ muted }: { muted: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2.2 6.2h2.3L8 3.2v9.6L4.5 9.8H2.2Z" fill="currentColor" />
      {muted ? <path d="M10.6 6.2l3.2 3.6M13.8 6.2l-3.2 3.6" /> : <path d="M10.6 5.4a3.6 3.6 0 0 1 0 5.2M12.4 3.6a6.2 6.2 0 0 1 0 8.8" />}
    </svg>
  );
}
