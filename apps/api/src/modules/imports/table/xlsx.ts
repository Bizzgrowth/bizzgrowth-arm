import { unzipSync } from 'fflate'
import { readSheet } from 'read-excel-file/universal'
import { TableLimitError } from './csv'

/*
 * Excel .xlsx con `read-excel-file` (JS puro, mantenida). Solo se leen los VALORES
 * guardados de cada celda: las fórmulas NUNCA se evalúan (si una celda tiene fórmula se toma el
 * último resultado que guardó Excel). Antes de descomprimir se revisa el índice del .zip: tamaño
 * declarado de lo que se va a leer (contra "bombas zip") y que sea un libro de Excel de verdad.
 */

export class InvalidSpreadsheetFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidSpreadsheetFileError'
  }
}

/** Tope de lo descomprimido (solo .xml del libro) y de entradas del .zip. */
const MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024
const MAX_ZIP_ENTRIES = 5_000

/** ¿Es un .zip con un libro de Excel (`xl/workbook.xml`)? Sin descomprimir nada. */
export function inspectXlsx(bytes: Uint8Array): void {
  let total = 0
  let entries = 0
  let workbook = false
  try {
    unzipSync(bytes, {
      filter: (f) => {
        entries++
        if (f.name === 'xl/workbook.xml') workbook = true
        if (f.name.endsWith('.xml') || f.name.endsWith('.rels')) total += f.originalSize
        return false
      },
    })
  } catch {
    throw new InvalidSpreadsheetFileError('El archivo .xlsx está dañado o no es un libro de Excel')
  }
  if (!workbook) {
    throw new InvalidSpreadsheetFileError('El archivo no es un libro de Excel (.xlsx)')
  }
  if (entries > MAX_ZIP_ENTRIES || total > MAX_UNCOMPRESSED_BYTES) {
    throw new InvalidSpreadsheetFileError('El libro de Excel es demasiado grande para importarlo')
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Celda de Excel → texto (números sin separadores de miles; fechas AAAA-MM-DD). */
export function cellToText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  if (typeof value === 'boolean') return value ? 'Sí' : 'No'
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`
  }
  return ''
}

/** Filas de la PRIMERA hoja del libro, como texto. */
export async function parseXlsx(
  bytes: Uint8Array,
  limits: { maxRows: number; maxColumns: number },
): Promise<string[][]> {
  inspectXlsx(bytes)
  let data: unknown[][]
  try {
    data = (await readSheet(bytes.slice().buffer)) as unknown[][]
  } catch {
    throw new InvalidSpreadsheetFileError('No se pudo leer la primera hoja del libro de Excel')
  }
  if (data.length > limits.maxRows) {
    throw new TableLimitError('rows', `El archivo tiene más de ${limits.maxRows - 1} filas`)
  }
  return data.map((row) => {
    if (row.length > limits.maxColumns) {
      throw new TableLimitError('columns', `El archivo tiene más de ${limits.maxColumns} columnas`)
    }
    return row.map(cellToText)
  })
}
