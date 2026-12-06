// SoundSage — reading big export files a piece at a time
//
// A listening-history export can run to hundreds of megabytes (Google's
// includes every YouTube video ever watched, not only music). Reading one
// whole into memory and parsing it in a single go is how a browser tab gets
// killed, so both readers here take the file in chunks of text, as it
// arrives from disk, and hand back one row / one entry at a time.
//
// Pure string handling: they run in the browser and in unit tests alike.

/**
 * A CSV reader that accepts text in arbitrary chunks. Handles quoted fields
 * (with doubled quotes inside, commas and line breaks), CRLF or LF line
 * ends, and a byte-order mark at the top.
 */
export class CsvReader {
  private field = '';
  private row: string[] = [];
  private quoted = false;
  /** The previous character was a quote inside a quoted field: either the end of it, or half of `""`. */
  private quotePending = false;
  private started = false;
  /** Whether the current row has any content (so blank lines aren't reported as rows). */
  private dirty = false;

  constructor(private readonly onRow: (row: string[]) => void) {}

  push(chunk: string): void {
    let text = chunk;
    if (!this.started) {
      this.started = true;
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    }
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      if (this.quoted) {
        if (this.quotePending) {
          this.quotePending = false;
          if (ch === '"') {
            this.field += '"';
            continue;
          }
          this.quoted = false; // that quote closed the field; fall through to handle `ch`
        } else if (ch === '"') {
          this.quotePending = true;
          continue;
        } else {
          this.field += ch;
          continue;
        }
      }
      if (ch === '"' && this.field === '') {
        this.quoted = true;
        this.dirty = true;
      } else if (ch === ',') {
        this.row.push(this.field);
        this.field = '';
        this.dirty = true;
      } else if (ch === '\n') {
        this.finishRow();
      } else if (ch === '\r') {
        // Part of a CRLF; the \n ends the row. A lone \r is dropped.
      } else {
        this.field += ch;
        this.dirty = true;
      }
    }
  }

  /** Call once after the last chunk, for a final row with no line break after it. */
  end(): void {
    this.quoted = false;
    this.quotePending = false;
    this.finishRow();
  }

  private finishRow(): void {
    if (this.dirty) {
      this.row.push(this.field);
      this.onRow(this.row);
    }
    this.row = [];
    this.field = '';
    this.dirty = false;
  }
}

/**
 * Reads a CSV with a header row and reports each later row as an object
 * keyed by column name. `onHeader` is called first, with the column names.
 */
export class CsvTableReader {
  private header: string[] | null = null;
  private readonly reader: CsvReader;

  constructor(
    onRow: (row: Record<string, string>) => void,
    onHeader?: (columns: string[]) => void
  ) {
    this.reader = new CsvReader((cells) => {
      if (!this.header) {
        this.header = cells.map((c) => c.trim());
        onHeader?.(this.header);
        return;
      }
      const row: Record<string, string> = {};
      for (let i = 0; i < this.header.length; i++) row[this.header[i]!] = cells[i] ?? '';
      onRow(row);
    });
  }

  push(chunk: string): void {
    this.reader.push(chunk);
  }
  end(): void {
    this.reader.end();
  }
}

/**
 * Reads a JSON file whose top level is one big array of objects, reporting
 * each object as soon as its closing brace arrives. Anything at the top
 * level that isn't an object is ignored. A malformed entry is skipped
 * rather than sinking the whole file.
 */
export class JsonArrayReader {
  private depth = 0;
  private inString = false;
  private escaped = false;
  private current = '';
  private sawArray = false;
  /** Entries that could not be parsed. */
  malformed = 0;

  constructor(private readonly onItem: (item: unknown) => void) {}

  /** True once the file's opening bracket has been seen — i.e. it looks like the right kind of file. */
  get isArray(): boolean {
    return this.sawArray;
  }

  push(chunk: string): void {
    // Characters of the entry being read are copied in runs, not one by one.
    let runStart = this.depth >= 2 ? 0 : -1;
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i]!;
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (ch === '\\') this.escaped = true;
        else if (ch === '"') this.inString = false;
        continue;
      }
      if (ch === '"') {
        this.inString = true;
      } else if (ch === '[' || ch === '{') {
        if (this.depth === 0 && ch === '[') this.sawArray = true;
        this.depth++;
        if (this.depth === 2 && ch === '{') {
          this.current = '';
          runStart = i;
        }
      } else if (ch === ']' || ch === '}') {
        this.depth--;
        if (this.depth === 1 && ch === '}' && runStart >= 0) {
          this.current += chunk.slice(runStart, i + 1);
          runStart = -1;
          this.emit();
        }
      }
    }
    if (runStart >= 0 && this.depth >= 2) this.current += chunk.slice(runStart);
  }

  end(): void {
    this.current = '';
  }

  private emit(): void {
    const text = this.current;
    this.current = '';
    try {
      this.onItem(JSON.parse(text));
    } catch {
      this.malformed++;
    }
  }
}

/**
 * Feeds a file to a reader in chunks. `source` is anything with a
 * `stream()` of bytes — a browser File or Blob.
 */
export async function feedText(
  source: { stream(): ReadableStream<Uint8Array> },
  push: (chunk: string) => void,
  onProgress?: (bytesRead: number) => void
): Promise<void> {
  const reader = source.stream().getReader();
  const decoder = new TextDecoder('utf-8');
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    push(decoder.decode(value, { stream: true }));
    onProgress?.(bytes);
  }
  const tail = decoder.decode();
  if (tail) push(tail);
}
