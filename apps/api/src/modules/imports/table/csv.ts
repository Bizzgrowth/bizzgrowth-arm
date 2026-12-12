/*
 * CSV: lectura tolerante a lo que exportan Excel, Google Sheets y los CRM colombianos, y
 * escritura segura para descargar.
 *  - Codificación: UTF-8 (con o sin BOM), UTF-16 con BOM ("Texto Unicode" de Excel) o, si no es
 *    UTF-8 válido, Windows-1252 (CSV "delimitado por comas" de Excel en español).
 *  - Separador: coma, punto y coma o tabulador (el más frecuente en la primera línea).
 *  - Comillas RFC 4180 ("" dentro de un campo entre comillas, saltos de línea dentro de comillas).
 *  - Escritura: las celdas que empiezan por = + - @ (o tabulador/retorno) llevan un apóstrofo
 *    delante para que una hoja de cálculo nunca las ejecute como fórmula (inyección CSV).
 */

export class TableLimitError extends Error {
  constructor(
    readonly kind: 'rows' | 'columns',
    message: string,
  ) {
    super(message)
    this.name = 'TableLimitError'
  }
}

/** Texto del archivo según su codificación (ver arriba). */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

const DELIMITERS = [',', ';', '\t'] as const

/** Separador más frecuente en la primera línea con contenido (fuera de comillas). */
export function detectDelimiter(text: string): string {
  const counts = new Map<string, number>(DELIMITERS.map((d) => [d, 0]))
  let quoted = false
  for (const ch of text.replace(/^[\r\n]+/, '')) {
    if (ch === '"') quoted = !quoted
    else if (!quoted && (ch === '\n' || ch === '\r')) break
    else if (!quoted && counts.has(ch)) counts.set(ch, (counts.get(ch) ?? 0) + 1)
  }
  let best = ','
  let max = 0
  for (const [d, n] of counts) {
    if (n > max) {
      best = d
      max = n
    }
  }
  return best
}

/**
 * Filas del CSV (cada una, arreglo de celdas). `maxRows` / `maxColumns` cortan la lectura en
 * cuanto se superan (un archivo enorme no se procesa entero).
 */
export function parseCsv(
  text: string,
  limits: { maxRows: number; maxColumns: number },
): string[][] {
  const delimiter = detectDelimiter(text)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let i = 0
  const pushCell = () => {
    row.push(cell)
    cell = ''
    if (row.length > limits.maxColumns) {
      throw new TableLimitError('columns', `El archivo tiene más de ${limits.maxColumns} columnas`)
    }
  }
  const pushRow = () => {
    pushCell()
    rows.push(row)
    row = []
    if (rows.length > limits.maxRows) {
      throw new TableLimitError('rows', `El archivo tiene más de ${limits.maxRows - 1} filas`)
    }
  }
  while (i < text.length) {
    const ch = text[i] as string
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i += 2
          continue
        }
        quoted = false
      } else {
        cell += ch
      }
      i++
      continue
    }
    if (ch === '"' && cell === '') quoted = true
    else if (ch === delimiter) pushCell()
    else if (ch === '\r' || ch === '\n') {
      pushRow()
      if (ch === '\r' && text[i + 1] === '\n') i++
    } else cell += ch
    i++
  }
  if (cell !== '' || row.length > 0) pushRow()
  return rows
}

/** Neutraliza una celda que una hoja de cálculo interpretaría como fórmula. */
export function neutralizeFormula(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
}

function quoteCell(value: string, delimiter: string): string {
  const safe = neutralizeFormula(value)
  return /["\r\n]/.test(safe) || safe.includes(delimiter) ? `"${safe.replaceAll('"', '""')}"` : safe
}

/**
 * CSV para descargar: BOM UTF-8 (Excel reconoce las tildes), `;` como separador (Excel en
 * español de Colombia usa coma decimal) y celdas protegidas contra fórmulas.
 */
export function toCsv(rows: readonly (readonly string[])[], delimiter = ';'): string {
  const body = rows.map((r) => r.map((c) => quoteCell(c, delimiter)).join(delimiter)).join('\r\n')
  return `﻿${body}\r\n`
}
