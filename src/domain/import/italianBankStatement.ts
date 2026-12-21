import {
  STRUCTURED_IMPORT_HEADERS,
  type RawImportCell,
  type RawStructuredImportRow,
} from './structuredImportTypes';

const ITALIAN_HEADERS = [
  ['data', 'data operazione', 'data contabile'],
  ['descrizione', 'causale', 'dettaglio movimento'],
  ['importo', 'importo eur', 'importo (eur)', 'importo (€)'],
] as const;

function normalizeHeader(cell: RawImportCell): string {
  return typeof cell === 'string'
    ? cell.trim().replace(/^\uFEFF/, '').trim().toLowerCase().replace(/\s+/gu, ' ')
    : '';
}

function normalizeItalianDate(cell: RawImportCell): RawImportCell {
  if (typeof cell !== 'string') return cell;
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(cell.trim());
  return match ? `${match[3]}-${match[2]}-${match[1]}` : cell;
}

/**
 * Recognize only the complete, unambiguous three-column Italian signed-EUR
 * layout. Unknown layouts fall through to the strict Aura validator.
 * Keep source row numbers, formula cells, malformed row lengths and merges.
 */
export function adaptItalianBankStatement(
  rows: RawStructuredImportRow[],
): RawStructuredImportRow[] {
  const header = rows[0];
  if (!header || header.cells.length !== 3) return rows;
  const names = header.cells.map(normalizeHeader);
  const positions = ITALIAN_HEADERS.map((aliases) =>
    names.findIndex((name) => aliases.some((alias) => alias === name)),
  );
  if (positions.some((index) => index < 0) || new Set(positions).size !== 3) return rows;

  return rows.map((row, index) => {
    // Merges are reported by original positional column, not header label.
    const mergedColumns = STRUCTURED_IMPORT_HEADERS.filter((_, canonicalIndex) =>
      row.mergedColumns?.includes(STRUCTURED_IMPORT_HEADERS[positions[canonicalIndex]]),
    );
    if (row.cells.length !== 3) return row;
    const cells = index === 0
      ? [...STRUCTURED_IMPORT_HEADERS]
      : positions.map((position, canonicalIndex) =>
        canonicalIndex === 0
          ? normalizeItalianDate(row.cells[position])
          : row.cells[position],
      );
    return { ...row, cells, mergedColumns };
  });
}
