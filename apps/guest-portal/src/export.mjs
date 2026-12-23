// Safe CSV export for guest leads. The file contains personal data — keep it out of Git.

export const CSV_COLUMNS = Object.freeze([
  'id',
  'created_at',
  'email',
  'company',
  'position',
  'phone',
  'consent_at',
]);

/**
 * Quote a cell and neutralize spreadsheet formula injection.
 * A leading apostrophe is ignored as text by Excel/LibreOffice for cells that would
 * otherwise start with =, +, -, @, tab or carriage return.
 */
export function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/u.test(text)) text = "'" + text;
  return '"' + text.replace(/"/gu, '""') + '"';
}

export function leadsToCsv(rows) {
  const lines = [CSV_COLUMNS.map(csvCell).join(',')];
  for (const row of rows) {
    lines.push(CSV_COLUMNS.map((column) => csvCell(row[column])).join(','));
  }
  // BOM lets Excel open Cyrillic UTF-8 correctly.
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
