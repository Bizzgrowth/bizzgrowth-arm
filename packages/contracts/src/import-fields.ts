import { LEAD_FIELDS, OWNER_FIELDS } from './import-fields-people'
import { PROPERTY_FIELDS } from './import-fields-properties'

/*
 * Importación masiva: CAMPOS que se pueden importar de cada entidad, con su etiqueta en
 * español, los sinónimos de encabezado que se reconocen solos, el tipo de valor (cómo se
 * interpreta la celda), un ejemplo para la plantilla y la nota de formato. Lo usan la API (mapeo
 * automático, conversión y plantillas) y la web (paso "Columnas" del asistente).
 *
 * Las reglas de validación NO viven aquí: son las mismas de crear propiedad, propietario y lead
 * (`propertyCreateSchema`, `ownerCreateSchema`, `leadCreateSchema`).
 */

export const IMPORT_ENTITIES = ['properties', 'owners', 'leads'] as const
export type ImportEntity = (typeof IMPORT_ENTITIES)[number]

export const IMPORT_ENTITY_LABELS: Record<ImportEntity, { singular: string; plural: string }> = {
  properties: { singular: 'propiedad', plural: 'propiedades' },
  owners: { singular: 'propietario', plural: 'propietarios' },
  leads: { singular: 'lead', plural: 'leads' },
}

/**
 * Cómo se interpreta la celda:
 *  - `text`: texto tal cual (recortado);
 *  - `money`: pesos colombianos ("$ 350.000.000", "350000000", "1.250.000,50");
 *  - `integer` / `decimal`: números ("3", "2,5");
 *  - `boolean`: Sí/No, X, 1/0, Verdadero/Falso;
 *  - `enum`: una de las opciones por su etiqueta en español (o su clave);
 *  - `list`: varios valores separados por coma, punto y coma o barra;
 *  - `phone`: celular (se normaliza a +57…); `phones`: varios celulares separados por coma;
 *  - `email`: correo.
 */
export type ImportFieldKind =
  | 'text'
  | 'money'
  | 'integer'
  | 'decimal'
  | 'boolean'
  | 'enum'
  | 'list'
  | 'phone'
  | 'phones'
  | 'email'

export interface ImportField {
  /** Clave interna (campo del contrato o derivado, p. ej. `operation`, `ownerPhone`). */
  key: string
  label: string
  kind: ImportFieldKind
  required: boolean
  /** Encabezados que se mapean solos (además de la etiqueta), ya normalizados. */
  synonyms: readonly string[]
  /** Valor de ejemplo para la plantilla. */
  example: string
  /** Nota de formato (plantilla y asistente). */
  hint?: string
  /** `enum`: valor interno → nombres aceptados (el primero es el que se muestra). */
  options?: Readonly<Record<string, readonly string[]>>
}

export const IMPORT_FIELDS: Readonly<Record<ImportEntity, readonly ImportField[]>> = {
  properties: PROPERTY_FIELDS,
  owners: OWNER_FIELDS,
  leads: LEAD_FIELDS,
}

/** Encabezado o etiqueta normalizado: minúsculas, sin tildes ni signos, espacios simples. */
export function normalizeHeader(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/m²/g, 'm2')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Mapeo campo → índice de columna del archivo (`null` = no se importa). */
export type ImportMapping = Record<string, number | null>

/**
 * Mapeo automático por encabezado: primero coincidencias exactas (etiqueta o sinónimo), luego
 * encabezados que EMPIEZAN por la etiqueta o un sinónimo ("Precio (COP)" → Precio). Cada
 * columna se usa una sola vez.
 */
export function autoMapColumns(entity: ImportEntity, headers: readonly string[]): ImportMapping {
  const fields = IMPORT_FIELDS[entity]
  const norm = headers.map(normalizeHeader)
  const names = (f: ImportField) => [normalizeHeader(f.label), ...f.synonyms.map(normalizeHeader)]
  const mapping: ImportMapping = Object.fromEntries(fields.map((f) => [f.key, null]))
  const used = new Set<number>()
  const pass = (match: (header: string, name: string) => boolean) => {
    for (const f of fields) {
      if (mapping[f.key] !== null) continue
      for (const name of names(f)) {
        const col = norm.findIndex((h, i) => !used.has(i) && h !== '' && match(h, name))
        if (col >= 0) {
          mapping[f.key] = col
          used.add(col)
          break
        }
      }
    }
  }
  pass((h, name) => h === name)
  pass((h, name) => h.startsWith(`${name} `))
  return mapping
}
