// Minimal CSV writing for the data export.

/**
 * Formats one cell. Quotes when needed, and defuses spreadsheet formulas:
 * a track called "=SUM(A1)" or "+44" would otherwise be evaluated by Excel
 * or Sheets when the file is opened, so text beginning with a formula
 * trigger gets a leading apostrophe (which spreadsheets hide).
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let text = value;
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** One CSV line, CRLF-terminated per RFC 4180. */
export function csvRow(cells: (string | number | null | undefined)[]): string {
  return cells.map(csvCell).join(',') + '\r\n';
}
