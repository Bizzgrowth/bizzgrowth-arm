import {
  IMPORT_ENTITY_LABELS,
  IMPORT_FIELDS,
  IMPORT_MAX_ROWS,
  type ImportEntity,
  type ImportFormat,
} from '@inmobiliaria/contracts'
import writeXlsxFile from 'write-excel-file/node'
import { toCsv } from './table/csv'

/*
 * Plantillas descargables: encabezados en español, una fila de ejemplo y, en el .xlsx, una
 * hoja "Instrucciones" con el formato de cada columna (moneda COP, años, Sí/No, listas). En el
 * CSV no caben notas sin romper la lectura: el asistente las muestra al lado del enlace.
 * La hoja de datos va PRIMERO (la importación lee solo la primera hoja).
 */

const GENERAL_NOTES = [
  'Llena una fila por registro debajo de los encabezados; puedes borrar la fila de ejemplo.',
  'Dinero en pesos colombianos (COP), sin decimales: 350000000 o $ 350.000.000.',
  'Años con 4 dígitos (AAAA). Sí/No en las columnas de verdadero o falso.',
  'Listas separadas por coma (por ejemplo: Piscina, Gimnasio).',
  `Máximo ${IMPORT_MAX_ROWS.toLocaleString('es-CO')} filas y 10 MB por archivo.`,
  'Las fotos y los videos no se importan: súbelos después en la ficha de cada propiedad.',
  'Las columnas se pueden reordenar o renombrar: en el asistente eliges qué columna es cada dato.',
]

export function templateFileName(entity: ImportEntity, format: ImportFormat): string {
  return `plantilla-${IMPORT_ENTITY_LABELS[entity].plural}.${format}`
}

export async function buildTemplate(entity: ImportEntity, format: ImportFormat): Promise<Buffer> {
  const fields = IMPORT_FIELDS[entity]
  const headers = fields.map((f) => f.label)
  const example = fields.map((f) => f.example)
  if (format === 'csv') return Buffer.from(toCsv([headers, example]), 'utf8')
  const bold = { fontWeight: 'bold' as const }
  const data = [
    headers.map((value) => ({ value, ...bold })),
    // Todo como texto: Excel no convierte celulares ni códigos en números.
    example.map((value) => ({ value, type: String })),
  ]
  const instructions = [
    ['Columna', 'Obligatoria', 'Formato', 'Ejemplo'].map((value) => ({ value, ...bold })),
    ...fields.map((f) => [
      { value: f.label },
      { value: f.required ? 'Sí' : 'No' },
      { value: f.hint ?? '' },
      { value: f.example, type: String },
    ]),
    [],
    [{ value: 'Notas', ...bold }],
    ...GENERAL_NOTES.map((value) => [{ value }]),
  ]
  return writeXlsxFile([
    {
      sheet: 'Datos',
      data,
      columns: fields.map((f) => ({ width: Math.max(14, Math.min(40, f.label.length + 6)) })),
      stickyRowsCount: 1,
    },
    {
      sheet: 'Instrucciones',
      data: instructions,
      columns: [{ width: 28 }, { width: 12 }, { width: 70 }, { width: 36 }],
    },
  ]).toBuffer()
}
