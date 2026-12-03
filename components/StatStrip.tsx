// SoundSage — StatStrip
// Horizontal row of 4-6 KPI tiles. Each tile: caption (Caps), big number
// (Display), and a small mono footer line. Pure presentation.

import { Caps, Display, Mono } from './primitives';

export interface StatTile {
  /** Short caption above the number (e.g. "UNIQUE TRACKS") */
  label: string;
  /** Display value. Accepts a pre-formatted string or any React node
   *  (e.g. a `<TweenNumber>` so the digits roll on range changes). */
  value: React.ReactNode;
  /** Optional small footnote rendered in mono below. Also accepts a node
   *  so footnote counts can animate too. */
  footnote?: React.ReactNode;
  /** Optional accent color for the value (defaults to var(--ink)) */
  accent?: 'ink' | 'ember' | 'seal' | 'moss';
  /** Change against the previous period, rendered as its own line. */
  delta?: StatDelta | null;
}

export interface StatDelta {
  /** (current − previous) / previous. */
  ratio: number;
  /** What it's measured against, e.g. "prior 4 weeks". */
  versus: string;
}

/** Change between two totals, or null when there is no fair baseline. */
export function deltaOf(current: number, previous: number | null | undefined, versus: string): StatDelta | null {
  if (previous == null || previous <= 0) return null;
  return { ratio: (current - previous) / previous, versus };
}

/** "▲ 12% vs prior 4 weeks" — arrow carries direction, so no colour-coding. */
export function DeltaLine({ delta }: { delta: StatDelta }) {
  const pct = Math.round(Math.abs(delta.ratio) * 100);
  const flat = pct === 0;
  const up = delta.ratio > 0;
  const shown = pct > 999 ? '999+' : String(pct);
  return (
    <span
      style={{
        fontFamily: 'var(--font-mono)',
        fontVariantNumeric: 'tabular-nums',
        fontSize: 10,
        letterSpacing: '0.05em',
        color: 'var(--muted)',
        whiteSpace: 'nowrap',
      }}
    >
      <span aria-hidden="true" style={{ color: flat ? 'var(--dim)' : 'var(--ink)', marginRight: 4 }}>
        {flat ? '◆' : up ? '▲' : '▼'}
      </span>
      <span className="sr-only">{flat ? 'unchanged' : up ? 'up' : 'down'} </span>
      {flat ? 'level with' : `${shown}% vs`} {delta.versus}
    </span>
  );
}

interface StatStripProps {
  tiles: StatTile[];
  loading?: boolean;
}

const ACCENT: Record<NonNullable<StatTile['accent']>, string> = {
  ink: 'var(--ink)',
  ember: 'var(--ember)',
  seal: 'var(--seal)',
  moss: 'var(--moss)',
};

export function StatStrip({ tiles, loading }: StatStripProps) {
  if (loading) return <StatStripSkeleton count={tiles.length || 4} />;

  return (
    <section
      className="stat-strip"
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${tiles.length}, 1fr)`,
        borderBottom: '1px solid var(--rule)',
      }}
    >
      {tiles.map((t, i) => (
        <div
          key={t.label}
          className="stat-strip-tile"
          style={{
            padding: '24px 24px 26px',
            borderRight: i < tiles.length - 1 ? '1px solid var(--rule)' : 'none',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <Caps>{t.label}</Caps>
          <Display
            size={42}
            weight={500}
            style={{
              display: 'block',
              color: ACCENT[t.accent ?? 'ink'],
              lineHeight: 1,
            }}
          >
            {t.value}
          </Display>
          {t.footnote && (
            <Mono
              style={{ fontSize: 10, color: 'var(--dim)', letterSpacing: '0.05em' }}
            >
              {t.footnote}
            </Mono>
          )}
          {t.delta && <DeltaLine delta={t.delta} />}
        </div>
      ))}
    </section>
  );
}

function StatStripSkeleton({ count }: { count: number }) {
  return (
    <section
      className="stat-strip"
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${count}, 1fr)`,
        borderBottom: '1px solid var(--rule)',
      }}
    >
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          style={{
            padding: '24px 24px 26px',
            borderRight: i < count - 1 ? '1px solid var(--rule)' : 'none',
          }}
        >
          <div style={{ height: 12, width: 80, background: 'var(--paper-2)', marginBottom: 12 }} />
          <div style={{ height: 38, width: 120, background: 'var(--paper-2)', marginBottom: 10 }} />
          <div style={{ height: 10, width: 60, background: 'var(--paper-2)' }} />
        </div>
      ))}
    </section>
  );
}
