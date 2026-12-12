import { IMPORT_MAX_COLUMNS, IMPORT_MAX_ROWS, type ImportFormat } from '@inmobiliaria/contracts'
import { decodeText, parseCsv, TableLimitError } from './csv'
import { InvalidSpreadsheetFileError, parseXlsx } from './xlsx'

/*
 * Tabla de un archivo importado: tipo por CONTENIDO (nunca por la extensión ni por el tipo
 * que declara el navegador), encabezados y filas de datos como texto, sin filas vacías.
 */

export { TableLimitError } from './csv'
export { InvalidSpreadsheetFileError } from './xlsx'

/** Archivo que no es CSV ni .xlsx (o es un Excel antiguo, un PDF, una imagen…). */
export class UnsupportedFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnsupportedFileError'
  }
}

export interface ParsedTable {
  headers: string[]
  /** Filas de datos con su número en el archivo (la fila 1 son los encabezados). */
  rows: { row: number; cells: string[] }[]
}

const startsWith = (bytes: Uint8Array, sig: readonly number[]) =>
  sig.every((b, i) => bytes[i] === b)

/** Firmas binarias que nunca son una tabla importable. */
const BINARY_SIGNATURES: readonly (readonly number[])[] = [
  [0x25, 0x50, 0x44, 0x46], // %PDF
  [0x89, 0x50, 0x4e, 0x47], // PNG
  [0xff, 0xd8, 0xff], // JPEG
  [0x47, 0x49, 0x46, 0x38], // GIF
  [0x52, 0x61, 0x72, 0x21], // RAR
  [0x1f, 0x8b], // gzip
  [0x7f, 0x45, 0x4c, 0x46], // ELF
  [0x4d, 0x5a], // ejecutable de Windows
]

/** Tipo REAL del archivo por su contenido. */
export function detectFormat(bytes: Uint8Array): ImportFormat {
  if (bytes.byteLength === 0) throw new UnsupportedFileError('El archivo está vacío')
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return 'xlsx'
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0])) {
    throw new UnsupportedFileError(
      'Es un Excel antiguo (.xls): ábrelo y guárdalo como .xlsx o CSV para importarlo',
    )
  }
  if (BINARY_SIGNATURES.some((sig) => startsWith(bytes, sig))) {
    throw new UnsupportedFileError('El archivo no es un CSV ni un Excel (.xlsx)')
  }
  // Texto: sin bytes nulos (salvo UTF-16 con BOM, que los tiene por diseño).
  const utf16 = startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff])
  if (!utf16 && bytes.subarray(0, 64 * 1024).includes(0)) {
    throw new UnsupportedFileError('El archivo no es un CSV ni un Excel (.xlsx)')
  }
  return 'csv'
}

const isBlank = (cells: readonly string[]) => cells.every((c) => c.trim() === '')

/** Lee la tabla: encabezados (primera fila no vacía) y filas de datos no vacías. */
export async function parseTable(bytes: Uint8Array, format: ImportFormat): Promise<ParsedTable> {
  // Tope de lectura con margen para filas vacías; el límite real se aplica después.
  const limits = { maxRows: IMPORT_MAX_ROWS * 2 + 1, maxColumns: IMPORT_MAX_COLUMNS }
  let raw: string[][]
  if (format === 'xlsx') {
    raw = await parseXlsx(bytes, limits)
  } else {
    const text = decodeText(bytes)
    if (text.includes('\u0000')) {
      throw new UnsupportedFileError('El archivo no es un CSV ni un Excel (.xlsx)')
    }
    raw = parseCsv(text, limits)
  }
  const headerIndex = raw.findIndex((r) => !isBlank(r))
  if (headerIndex < 0) throw new UnsupportedFileError('El archivo no tiene datos')
  const headers = (raw[headerIndex] ?? []).map((h) => h.trim())
  while (headers.length > 0 && headers[headers.length - 1] === '') headers.pop()
  if (headers.length === 0) throw new UnsupportedFileError('El archivo no tiene encabezados')
  const rows: ParsedTable['rows'] = []
  for (let i = headerIndex + 1; i < raw.length; i++) {
    const cells = (raw[i] ?? []).slice(0, headers.length).map((c) => c.trim())
    if (isBlank(cells)) continue
    while (cells.length < headers.length) cells.push('')
    rows.push({ row: i + 1, cells })
    if (rows.length > IMPORT_MAX_ROWS) {
      throw new TableLimitError('rows', `El archivo tiene más de ${IMPORT_MAX_ROWS} filas de datos`)
    }
  }
  if (rows.length === 0) throw new UnsupportedFileError('El archivo no tiene filas de datos')
  return { headers, rows }
}

/** ¿Es un error "del archivo" (se responde al usuario con su mensaje)? */
export function isFileError(err: unknown): err is Error {
  return (
    err instanceof UnsupportedFileError ||
    err instanceof TableLimitError ||
    err instanceof InvalidSpreadsheetFileError
  )
}
