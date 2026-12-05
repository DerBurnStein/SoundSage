// SoundSage — song credits: reading what the catalogues say
//
// The pure half of lib/credits.ts. MusicBrainz describes who did what on a
// recording as a list of "relationships" (producer, vocal, instrument …) and
// credits the writers on the underlying work; this turns that into the few
// groups a record sleeve would print. No database or network.

export interface CreditPerson {
  name: string;
  /** What they did, when it is worth saying: "vocals, guitar". */
  detail?: string;
}

export interface CreditGroup {
  role: string;
  people: CreditPerson[];
}

// ─── MusicBrainz shapes (the parts that are read) ───────────────────────────

interface MbArtistRef {
  id?: string;
  name?: string;
}

export interface MbRelation {
  type?: string;
  'target-type'?: string;
  /** How the artist is credited on this release, when it differs from their usual name. */
  'target-credit'?: string;
  attributes?: string[];
  artist?: MbArtistRef | null;
  work?: { title?: string; relations?: MbRelation[] | null } | null;
}

export interface MbRecording {
  id?: string;
  title?: string;
  length?: number | null;
  relations?: MbRelation[] | null;
}

// ─── Grouping ───────────────────────────────────────────────────────────────

const WRITING = new Set(['composer', 'lyricist', 'writer', 'librettist']);
const PRODUCING = new Set(['producer']);
const PERFORMING = new Set([
  'vocal',
  'instrument',
  'performer',
  'performing orchestra',
  'conductor',
  'chorus master',
  'concertmaster',
]);
const ENGINEERING = new Set([
  'engineer',
  'mix',
  'recording',
  'mastering',
  'programming',
  'editor',
  'arranger',
  'instrument arranger',
  'vocal arranger',
  'orchestrator',
]);

const MAX_PEOPLE = 14;

function nameOf(r: MbRelation): string | null {
  const name = (r['target-credit'] || r.artist?.name || '').trim();
  return name ? name.slice(0, 120) : null;
}

/** "drums (drum set)" → "drums"; MusicBrainz's instrument names carry clarifications. */
function tidyAttribute(attr: string): string {
  return attr.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
}

/** What a performing or engineering relationship says the person did. */
function describe(r: MbRelation): string | null {
  const attrs = (r.attributes ?? []).map(tidyAttribute).filter(Boolean);
  // "additional", "guest", "solo" qualify the role rather than name it.
  const qualifiers = new Set(['additional', 'guest', 'solo', 'assistant', 'co', 'executive', 'associate']);
  const named = attrs.filter((a) => !qualifiers.has(a));
  switch (r.type) {
    case 'vocal':
      return named.length > 0 ? named.join(', ') : 'vocals';
    case 'instrument':
      return named.length > 0 ? named.join(', ') : null;
    case 'performer':
      return null;
    case 'performing orchestra':
      return 'orchestra';
    case 'mix':
      return 'mixing';
    case 'recording':
      return 'recording';
    case 'engineer':
      return attrs.includes('assistant') ? 'assistant engineer' : 'engineer';
    case 'instrument arranger':
    case 'vocal arranger':
    case 'arranger':
      return named.length > 0 ? `${named.join(', ')} arrangement` : 'arrangement';
    default:
      return r.type ?? null;
  }
}

/** Collects people in first-seen order, merging what each one did. */
class Roster {
  private order: string[] = [];
  private details = new Map<string, string[]>();

  add(name: string, detail: string | null): void {
    const key = name.toLowerCase();
    if (!this.details.has(key)) {
      this.details.set(key, []);
      this.order.push(name);
    }
    const list = this.details.get(key)!;
    if (detail && !list.includes(detail)) list.push(detail);
  }

  people(withDetail: boolean): CreditPerson[] {
    return this.order.slice(0, MAX_PEOPLE).map((name) => {
      const detail = this.details.get(name.toLowerCase())!;
      return withDetail && detail.length > 0 ? { name, detail: detail.slice(0, 5).join(', ') } : { name };
    });
  }

  get size(): number {
    return this.order.length;
  }
}

/**
 * The credits MusicBrainz holds for a recording, as sleeve-style groups:
 * written by, produced by, performed by, engineering. Empty when it holds
 * none — which is common; coverage is best for well-loved records.
 */
export function creditsFromRecording(recording: MbRecording | null | undefined): CreditGroup[] {
  const writers = new Roster();
  const producers = new Roster();
  const performers = new Roster();
  const engineers = new Roster();

  for (const r of recording?.relations ?? []) {
    if (!r) continue;
    // Writers are credited on the work the recording is a performance of.
    if (r.work) {
      for (const w of r.work.relations ?? []) {
        const name = w && w.type && WRITING.has(w.type) ? nameOf(w) : null;
        if (name) writers.add(name, null);
      }
      continue;
    }
    const name = nameOf(r);
    if (!name || !r.type) continue;
    if (WRITING.has(r.type)) writers.add(name, null);
    else if (PRODUCING.has(r.type)) producers.add(name, null);
    else if (PERFORMING.has(r.type)) performers.add(name, describe(r));
    else if (ENGINEERING.has(r.type)) engineers.add(name, describe(r));
  }

  const groups: CreditGroup[] = [];
  if (writers.size > 0) groups.push({ role: 'Written by', people: writers.people(false) });
  if (producers.size > 0) groups.push({ role: 'Produced by', people: producers.people(false) });
  if (performers.size > 0) groups.push({ role: 'Performed by', people: performers.people(true) });
  if (engineers.size > 0) groups.push({ role: 'Recorded and mixed by', people: engineers.people(true) });
  return groups;
}

/**
 * Of the recordings filed under one ISRC, the one that is the track being
 * played: closest in length. (An ISRC should name one recording, but the
 * same code is sometimes attached to an edit as well.)
 */
export function pickRecording(recordings: MbRecording[], durationMs: number | null): MbRecording | null {
  const withIds = recordings.filter((r) => r && r.id);
  if (withIds.length === 0) return null;
  if (!durationMs) return withIds[0]!;
  const distance = (r: MbRecording) => (r.length ? Math.abs(r.length - durationMs) : 60_000);
  return withIds.slice().sort((a, b) => distance(a) - distance(b))[0]!;
}

// ─── Copyright line ─────────────────────────────────────────────────────────

export interface SpCopyright {
  text?: string;
  type?: string;
}

/**
 * The line a record sleeve would carry. Spotify gives the recording (℗) and
 * composition (©) copyrights separately, usually with the same holder; the
 * ℗ one belongs to the recording, so it is preferred.
 */
export function copyrightLine(copyrights: SpCopyright[] | null | undefined): string | null {
  const usable = (copyrights ?? []).filter((c) => c && typeof c.text === 'string' && c.text.trim());
  const chosen = usable.find((c) => c.type === 'P') ?? usable[0];
  if (!chosen) return null;
  const symbol = chosen.type === 'P' ? '℗' : '©';
  const text = chosen
    .text!.trim()
    .replace(/^\((?:P|C)\)\s*/i, '')
    .replace(/^[℗©]\s*/, '')
    .slice(0, 160);
  return text ? `${symbol} ${text}` : null;
}
