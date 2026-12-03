// SoundSage — primitive UI components
// These are the atomic building blocks used throughout the dashboard.
// No data fetching — purely presentational.

import React from 'react';

// ─────────────────────────────────────────────────────
// Rule — horizontal divider
// ─────────────────────────────────────────────────────
interface RuleProps {
  thick?:  boolean;
  dashed?: boolean;
  className?: string;
}
export function Rule({ thick = false, dashed = false, className }: RuleProps) {
  return (
    <div
      className={className}
      style={{
        height: thick ? 2 : 1,
        width: '100%',
        background: dashed ? 'transparent' : 'var(--rule)',
        backgroundImage: dashed
          ? 'repeating-linear-gradient(90deg, var(--rule) 0 4px, transparent 4px 8px)'
          : 'none',
      }}
    />
  );
}

// ─────────────────────────────────────────────────────
// Caps — uppercase label with vertical rule kicker
// ─────────────────────────────────────────────────────
interface CapsProps {
  children: React.ReactNode;
  className?: string;
}
export function Caps({ children, className }: CapsProps) {
  return (
    <span
      className={className}
      style={{
        fontFamily: 'var(--font-sans)',
        fontSize: 10,
        fontWeight: 600,
        letterSpacing: '0.18em',
        textTransform: 'uppercase',
        color: 'var(--seal)',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
      }}
    >
      {/* Vertical rule kicker — East Asian editorial motif */}
      <span aria-hidden="true" style={{ width: 2, height: 11, background: 'var(--seal)', display: 'inline-block' }} />
      {children}
    </span>
  );
}

// ─────────────────────────────────────────────────────
// Mono — tabular-numeral monospace span
// ─────────────────────────────────────────────────────
interface MonoProps {
  children: React.ReactNode;
  style?:   React.CSSProperties;
  className?: string;
}
export function Mono({ children, style, className }: MonoProps) {
  return (
    <span
      className={className}
      style={{
        fontFamily: 'var(--font-mono)',
        fontVariantNumeric: 'tabular-nums',
        ...style,
      }}
    >
      {children}
    </span>
  );
}

// ─────────────────────────────────────────────────────
// Display — editorial serif headline (Noto Serif JP / Shippori Mincho)
// ─────────────────────────────────────────────────────
interface DisplayProps {
  children:   React.ReactNode;
  size?:      number | string;
  weight?:    number;
  italic?:    boolean;
  style?:     React.CSSProperties;
  className?: string;
}
export function Display({
  children,
  size   = 64,
  weight = 500,
  italic = false,
  style,
  className,
}: DisplayProps) {
  return (
    <span
      className={className}
      style={{
        fontFamily: italic ? 'var(--font-mincho)' : 'var(--font-serif)',
        fontSize:   size,
        fontWeight: weight,
        fontStyle:  italic ? 'italic' : 'normal',
        letterSpacing: '-0.02em',
        lineHeight: 0.95,
        color: 'var(--ink)',
        display: 'inline-block',
        ...style,
      }}
    >
      {children}
    </span>
  );
}

// ─────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────
export function pad2(n: number): string {
  return n.toString().padStart(2, '0');
}

export function fmtMins(m: number): string {
  const h = Math.floor(m / 60);
  const min = m % 60;
  return h === 0 ? `${min}m` : `${h}h ${min.toString().padStart(2, '0')}m`;
}

export function fmtMs(ms: number): string {
  return fmtMins(Math.round(ms / 60_000));
}

export function hourLabel(h: number): string {
  if (h === 0)  return '12AM';
  if (h === 12) return '12PM';
  return h < 12 ? `${h}AM` : `${h - 12}PM`;
}

// ─────────────────────────────────────────────────────
// cleanTrackName / cleanAlbumName
// Strip Spotify's noisy display suffixes for dashboard rendering.
// We keep the original name in the DB so search/dedup is unaffected.
//
// Examples:
//   "Bohemian Rhapsody - 2011 Remaster"           → "Bohemian Rhapsody"
//   "Separate Ways (Worlds Apart) [2023 Remaster]"→ "Separate Ways"
//   "Heroes - 2017 Remaster"                       → "Heroes"
//   "Dreams - 2004 Remaster"                       → "Dreams"
// ─────────────────────────────────────────────────────

const META_SUFFIX_RE =
  /\s*-\s*(remastered?|deluxe|version|mix|edit|live|acoustic|mono|stereo|bonus track|single version|album version|radio edit|extended (mix|version)|original (mix|version)|club mix|acoustic version|live version|demo|alternate take|alternate version|\d{4}\s*remaster(ed)?)\b.*$/i;

export function cleanTrackName(name: string): string {
  if (!name) return '';
  let cleaned = name.trim();

  // Iteratively strip trailing (...) or [...] groups. Catches "(feat. X)",
  // "[2023 Remaster]", "(Deluxe Edition)", "(Live at the BBC)", etc.
  // Bails if stripping would empty the string (e.g. "(Untitled)").
  for (let i = 0; i < 5; i++) {
    const next = cleaned.replace(/\s*[([][^)\]]*[)\]]\s*$/, '').trim();
    if (next === cleaned || next.length === 0) break;
    cleaned = next;
  }

  // Strip trailing " - Remaster" style markers
  cleaned = cleaned.replace(META_SUFFIX_RE, '').trim();

  return cleaned || name; // never return empty — fall back to original
}

export const cleanAlbumName = cleanTrackName;

// ─────────────────────────────────────────────────────
// Artwork — album cover / artist portrait tile
// ─────────────────────────────────────────────────────

// Spotify serves each image at several sizes; the size is encoded in the
// id's prefix. The catalogue stores the largest (640px), which is far more
// than a 48px list thumbnail needs, so swap in the nearest smaller rendition.
const SPOTIFY_IMAGE_RE = /^(https:\/\/i\.scdn\.co\/image\/)(ab67616d|ab676161)0000(b273|e5eb)(.+)$/;

/**
 * Returns the smallest Spotify rendition that still looks sharp at
 * `displayPx` on a high-density screen. Unknown URLs pass through untouched.
 */
export function sizedImage(url: string | null | undefined, displayPx: number): string | null {
  if (!url) return null;
  const m = SPOTIFY_IMAGE_RE.exec(url);
  if (!m) return url;
  const [, base, kind, , rest] = m;
  const needed = displayPx * 2;
  if (kind === 'ab67616d') {
    // album covers: 64 / 300 / 640
    const size = needed <= 64 ? '00004851' : needed <= 300 ? '00001e02' : '0000b273';
    return `${base}${kind}${size}${rest}`;
  }
  // artist portraits: 160 / 320 / 640
  const size = needed <= 160 ? '0000f178' : needed <= 320 ? '00005174' : '0000e5eb';
  return `${base}${kind}${size}${rest}`;
}

interface ArtworkProps {
  src:       string | null | undefined;
  /** Rendered width and height in px. */
  size:      number;
  /** Circular crop — used for artists. */
  round?:    boolean;
  /** Shown when there's no image: a single character, usually a kanji. */
  fallback?: string;
  alt?:      string;
  style?:    React.CSSProperties;
}

export function Artwork({ src, size, round = false, fallback = '音', alt = '', style }: ArtworkProps) {
  const url = sizedImage(src, size);
  return (
    <span
      className="artwork"
      data-round={round ? 'true' : undefined}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42), ...style }}
    >
      {url ? (
        // Plain <img>: these are small, already-sized CDN thumbnails, and
        // next/image would route every one through the app's own server.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={alt} width={size} height={size} loading="lazy" decoding="async" />
      ) : (
        <span aria-hidden="true">{fallback}</span>
      )}
    </span>
  );
}

// ─────────────────────────────────────────────────────
// Spotify links
// ─────────────────────────────────────────────────────

const SPOTIFY_ID_RE = /^[A-Za-z0-9]{22}$/;

/** open.spotify.com URL for a track or artist, or null if the id isn't a real Spotify id. */
export function spotifyUrl(kind: 'track' | 'artist' | 'album', id: string | null | undefined): string | null {
  if (!id || !SPOTIFY_ID_RE.test(id)) return null;
  return `https://open.spotify.com/${kind}/${id}`;
}

interface SpotifyLinkProps {
  kind:      'track' | 'artist' | 'album';
  id:        string | null | undefined;
  children:  React.ReactNode;
  /** Used for the accessible name: "Open <label> on Spotify". */
  label?:    string;
}

/** Wraps children in a new-tab link to Spotify when the id is linkable; otherwise renders them bare. */
export function SpotifyLink({ kind, id, children, label }: SpotifyLinkProps) {
  const href = spotifyUrl(kind, id);
  if (!href) return <>{children}</>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="quiet-link"
      title={label ? `Open ${label} on Spotify` : 'Open on Spotify'}
    >
      {children}
    </a>
  );
}
