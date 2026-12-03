// SoundSage — GenreBar
// Horizontal stacked bar showing genre composition. Each segment hovers to
// surface its name + percentage; the heading swaps to highlight the focus.

'use client';

import { useState } from 'react';
import { Caps, Mono } from '../primitives';
import type { GenreStat } from '../../types';

// Segments are coloured by rank, not by name. The old name → colour table
// only knew ten words ("indie", "rock", "pop"…), so real genre vocabularies
// ("art rock", "neo soul", "city pop") all fell through to the same grey
// and the bar rendered as one flat slab. Ranking through the tab's own
// pigments keeps every segment distinct and on-palette in all five themes;
// the second pass repeats the hues as lighter tints.
const PIGMENTS = ['--ink', '--ember', '--sky', '--moss', '--gold', '--plum'];

function segmentColor(index: number, name: string): string {
  if (name === 'other') return 'var(--paper-3)';
  const pigment = PIGMENTS[index % PIGMENTS.length]!;
  const pass = Math.floor(index / PIGMENTS.length);
  if (pass === 0) return `var(${pigment})`;
  const strength = pass === 1 ? 62 : 38;
  return `color-mix(in srgb, var(${pigment}) ${strength}%, var(--paper))`;
}

/** Light tints and the "other" slab need dark labels; saturated ones, paper. */
function labelColor(index: number, name: string): string {
  if (name === 'other') return 'var(--ink)';
  return Math.floor(index / PIGMENTS.length) >= 2 ? 'var(--ink)' : 'var(--paper)';
}

/** An honest one-line reading of how concentrated the listening is. */
function headline(top: GenreStat | undefined): React.ReactNode {
  if (!top) return '—';
  const name = <em>{top.name.toLowerCase()}</em>;
  const share = top.share;
  if (share >= 0.5)  return <>Mostly {name}, with company</>;
  if (share >= 0.3)  return <>About a third {name}, the rest a mosaic</>;
  if (share >= 0.2)  return <>A quarter {name}, the rest a mosaic</>;
  if (share >= 0.12) return <>{name} leads a varied field</>;
  return <>A wide spread, {name} just ahead</>;
}

interface GenreBarProps {
  data:     GenreStat[];
  loading?: boolean;
}

export function GenreBar({ data, loading }: GenreBarProps) {
  const [hover, setHover] = useState<number | null>(null);

  if (loading) {
    return (
      <div style={{ padding: '24px 28px', borderBottom: '1px solid var(--rule)' }}>
        <div style={{ height: 56, background: 'var(--paper-2)' }} />
      </div>
    );
  }
  if (!data.length) {
    return (
      <section style={{ padding: '24px 28px', borderBottom: '1px solid var(--rule)' }}>
        <div style={{ maxWidth: 1200, margin: '0 auto' }}>
          <div style={{ marginBottom: 14 }}>
            <Caps>Fig. 三 — Genre composition</Caps>
          </div>
          <div
            style={{
              padding: '32px 24px',
              textAlign: 'center',
              border: '1px dashed var(--rule)',
            }}
          >
            <p
              style={{
                fontFamily: 'var(--font-mincho)',
                fontStyle: 'italic',
                fontSize: 16,
                color: 'var(--muted)',
                lineHeight: 1.55,
              }}
            >
              Genres are still being gathered for the artists in this window —
              they’ll appear here on their own in a few minutes.
            </p>
          </div>
        </div>
      </section>
    );
  }

  const focused = hover != null ? data[hover] : null;
  // The leading genre for the headline is the largest named one, never the
  // "other" bucket.
  const top = data.find((g) => g.name !== 'other');

  return (
    <section style={{
      padding: '24px 28px',
      borderBottom: '1px solid var(--rule)',
    }}>
    <div style={{ maxWidth: 1200, margin: '0 auto' }}>
      <div style={{ marginBottom: 18 }}>
        <Caps>Fig. 三 — Genre composition</Caps>
        <h3 style={{
          fontFamily: 'var(--font-serif)',
          fontWeight: 400,
          fontSize: 22,
          marginTop: 6,
          letterSpacing: '-0.01em',
          minHeight: '1.4em', // prevent text-shift when swapping the heading
        }}>
          {focused ? (
            <>
              <em>{focused.name === 'other' ? 'everything else' : focused.name}</em>
              <span style={{ color: 'var(--muted)', fontFamily: 'var(--font-mincho)', fontStyle: 'italic' }}>
                {' · '}
              </span>
              <Mono style={{ fontSize: 16 }}>{focused.plays.toLocaleString('en-US')} plays</Mono>
              <span style={{ color: 'var(--dim)' }}>
                {' · '}
                {(focused.share * 100).toFixed(1)}% of period
              </span>
            </>
          ) : (
            headline(top)
          )}
        </h3>
      </div>

      {/* Stacked bar */}
      <div
        role="img"
        aria-label={
          'Genre shares: ' +
          data
            .slice(0, 6)
            .map((g) => `${g.name === 'other' ? 'everything else' : g.name} ${(g.share * 100).toFixed(0)}%`)
            .join(', ')
        }
        style={{ display: 'flex', height: 60, width: '100%', border: '1px solid var(--rule)' }}
      >
        {data.map((g, i) => {
          const pct   = (g.share * 100).toFixed(1);
          const color = segmentColor(i, g.name);
          const isHv  = hover === i;
          return (
            <div key={g.name}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              style={{
                width: `${g.share * 100}%`,
                background: color,
                borderRight: i < data.length - 1 ? '1px solid var(--paper)' : 'none',
                position: 'relative',
                cursor: 'default',
                outline: isHv ? '2px solid var(--ink)' : 'none',
                outlineOffset: isHv ? -2 : 0,
                opacity: hover == null || isHv ? 1 : 0.55,
                transition: 'opacity 0.15s, outline 0.15s, width 500ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            >
              {g.share >= 0.08 && (
                <span style={{
                  position: 'absolute', left: 8, bottom: 6,
                  fontFamily: 'var(--font-mono)', fontSize: 10,
                  color: labelColor(i, g.name), letterSpacing: '0.05em',
                  pointerEvents: 'none',
                }}>{pct}%</span>
              )}
            </div>
          );
        })}
      </div>

      {/* Legend grid */}
      <div className="genre-legend" style={{
        display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)',
        gap: '8px 24px', marginTop: 18,
      }}>
        {data.map((g, i) => {
          const isHv = hover === i;
          return (
            <div
              key={g.name}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              style={{
                display: 'flex', alignItems: 'baseline', gap: 8,
                paddingBottom: 6, borderBottom: '1px dotted var(--rule)',
                cursor: 'default',
                opacity: hover == null || isHv ? 1 : 0.6,
                transition: 'opacity 0.15s',
                minWidth: 0,
              }}
            >
              <span style={{
                width: 10, height: 10, background: segmentColor(i, g.name),
                border: g.name === 'other' ? '1px solid var(--rule)' : 'none',
                display: 'inline-block', flexShrink: 0,
              }} />
              <span style={{
                fontFamily: 'var(--font-serif)',
                fontSize: 16,
                color: 'var(--ink)',
                flex: 1,
                minWidth: 0,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                fontWeight: isHv ? 700 : 400,
              }}>{g.name === 'other' ? 'everything else' : g.name}</span>
              <Mono style={{ fontSize: 11, color: 'var(--muted)' }}>{(g.share * 100).toFixed(0)}%</Mono>
            </div>
          );
        })}
      </div>
    </div>
    </section>
  );
}
