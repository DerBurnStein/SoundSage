// SoundSage — ThemeProvider
// Owns user-tunable client preferences: theme, density, accent colour,
// number format, and reduce-motion. Each value persists in localStorage
// and is exposed via the useTheme() context so any client component can
// read or write it.
//
// The palette itself is applied before first paint by a small inline
// script in app/layout.tsx (it reads the same localStorage keys and sets
// the same data-* attributes on <html>), so a midnight-theme user never
// sees a flash of the paper palette on load. This provider then takes
// over: it reads the stored values into React state after mount and keeps
// the attributes in step with state from there on.

'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react';
import { usePathname } from 'next/navigation';
import type {
  TabId,
  ThemeId,
  DensityId,
  AccentId,
  NumberFormatId,
} from '../types';

// The home page is the Listen page for anyone signed in (see app/page.tsx)
// and the landing page for everyone else, which keeps the plain washi
// palette — hence '' is resolved separately, below. Pages that belong to no
// tab (privacy, terms, a 404) use the Overview palette, the site's default.
const TAB_FROM_SEGMENT: Record<string, TabId> = {
  playlists: 'listen',
  overview:  'overview',
  history:   'history',
  patterns:  'patterns',
  tracks:    'tracks',
  artists:   'artists',
};

export const THEME_STORAGE = {
  theme:        'soundsage:theme',
  density:      'soundsage:density',
  accent:       'soundsage:accent',
  numberFormat: 'soundsage:number-format',
  reduceMotion: 'soundsage:reduce-motion',
} as const;

const VALID_THEMES:        readonly ThemeId[]        = ['paper', 'midnight'];
const VALID_DENSITIES:     readonly DensityId[]      = ['compact', 'regular', 'roomy'];
const VALID_ACCENTS:       readonly AccentId[]       = ['ink', 'ember', 'seal', 'moss'];
const VALID_NUMBER_FORMAT: readonly NumberFormatId[] = ['grouped', 'plain'];

// useLayoutEffect warns during server rendering; on the server there is no
// layout to wait for, so a plain effect (which also never runs there) is
// the right stand-in.
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect;

interface ThemeContextValue {
  theme:        ThemeId;
  density:      DensityId;
  accent:       AccentId;
  numberFormat: NumberFormatId;
  reduceMotion: boolean;
  setTheme:        (t: ThemeId)        => void;
  setDensity:      (d: DensityId)      => void;
  setAccent:       (a: AccentId)       => void;
  setNumberFormat: (f: NumberFormatId) => void;
  setReduceMotion: (b: boolean)        => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/** Read every user pref (and its setter) from anywhere inside the tree. */
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be called inside <ThemeProvider>');
  }
  return ctx;
}

interface ThemeProviderProps {
  /** Server-side default — used for the initial render to avoid hydration drift. */
  theme?:   ThemeId;
  density?: DensityId;
  /** Whether the visitor has a session (or is in the demo): decides what the home page is. */
  signedIn?: boolean;
  children: React.ReactNode;
}

export function ThemeProvider({
  theme:   initialTheme   = 'paper',
  density: initialDensity = 'regular',
  signedIn = false,
  children,
}: ThemeProviderProps) {
  const pathname = usePathname();
  const segment  = pathname.split('/')[1] ?? '';
  const tab: TabId =
    segment === '' ? (signedIn ? 'listen' : 'overview') : (TAB_FROM_SEGMENT[segment] ?? 'overview');

  const [theme,        setThemeState]        = useState<ThemeId>(initialTheme);
  const [density,      setDensityState]      = useState<DensityId>(initialDensity);
  const [accent,       setAccentState]       = useState<AccentId>('ink');
  const [numberFormat, setNumberFormatState] = useState<NumberFormatId>('grouped');
  const [reduceMotion, setReduceMotionState] = useState<boolean>(false);
  // False until stored preferences have been read. Until then the inline
  // script's attributes are the truth and must not be overwritten with the
  // server defaults held in state.
  const [hydrated, setHydrated] = useState(false);

  // ─── Read stored preferences once, before the first paint ───────────────
  useBeforePaint(() => {
    let systemDark = false;
    let systemReduced = false;
    try {
      systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      systemReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {}
    try {
      const t = localStorage.getItem(THEME_STORAGE.theme)        as ThemeId        | null;
      const d = localStorage.getItem(THEME_STORAGE.density)      as DensityId      | null;
      const a = localStorage.getItem(THEME_STORAGE.accent)       as AccentId       | null;
      const n = localStorage.getItem(THEME_STORAGE.numberFormat) as NumberFormatId | null;
      const m = localStorage.getItem(THEME_STORAGE.reduceMotion);
      if (t && (VALID_THEMES as readonly string[]).includes(t)) setThemeState(t);
      // No stored choice yet: follow the device's light/dark setting.
      else if (systemDark) setThemeState('midnight');
      if (d && (VALID_DENSITIES     as readonly string[]).includes(d)) setDensityState(d);
      if (a && (VALID_ACCENTS       as readonly string[]).includes(a)) setAccentState(a);
      if (n && (VALID_NUMBER_FORMAT as readonly string[]).includes(n)) setNumberFormatState(n);
      if (m === '1') setReduceMotionState(true);
      else if (m === null && systemReduced) setReduceMotionState(true);
    } catch {
      // localStorage may be disabled (private mode, embedded webview, etc.).
      if (systemDark) setThemeState('midnight');
      if (systemReduced) setReduceMotionState(true);
    }
    setHydrated(true);
  }, []);

  // ─── Keep the data-* attributes on <html> in step with state ────────────
  // Before paint, so switching tabs never shows one frame of the new page
  // in the previous tab's palette.
  useBeforePaint(() => {
    if (!hydrated) return;
    const root = document.documentElement;
    const unchanged =
      root.dataset.theme === theme &&
      root.dataset.density === density &&
      root.dataset.tab === tab &&
      root.dataset.accent === accent &&
      root.dataset.reduceMotion === (reduceMotion ? 'true' : 'false');
    if (unchanged) return;

    root.classList.add('no-transitions');
    root.dataset.theme        = theme;
    root.dataset.density      = density;
    root.dataset.tab          = tab;
    root.dataset.accent       = accent;
    root.dataset.reduceMotion = reduceMotion ? 'true' : 'false';
    const id = requestAnimationFrame(() => {
      root.classList.remove('no-transitions');
    });
    return () => cancelAnimationFrame(id);
  }, [hydrated, theme, density, tab, accent, reduceMotion]);

  // ─── Setters that also persist ──────────────────────────────────────────
  const setTheme = useCallback((t: ThemeId) => {
    setThemeState(t);
    try { localStorage.setItem(THEME_STORAGE.theme, t); } catch {}
  }, []);

  const setDensity = useCallback((d: DensityId) => {
    setDensityState(d);
    try { localStorage.setItem(THEME_STORAGE.density, d); } catch {}
  }, []);

  const setAccent = useCallback((a: AccentId) => {
    setAccentState(a);
    try { localStorage.setItem(THEME_STORAGE.accent, a); } catch {}
  }, []);

  const setNumberFormat = useCallback((f: NumberFormatId) => {
    setNumberFormatState(f);
    try { localStorage.setItem(THEME_STORAGE.numberFormat, f); } catch {}
  }, []);

  const setReduceMotion = useCallback((b: boolean) => {
    setReduceMotionState(b);
    try { localStorage.setItem(THEME_STORAGE.reduceMotion, b ? '1' : '0'); } catch {}
  }, []);

  return (
    <ThemeContext.Provider
      value={{
        theme, density, accent, numberFormat, reduceMotion,
        setTheme, setDensity, setAccent, setNumberFormat, setReduceMotion,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}
