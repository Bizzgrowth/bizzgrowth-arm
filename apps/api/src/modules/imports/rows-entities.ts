import {
  AMENITY_LABELS,
  type ImportMapping,
  type ImportRowError,
  type LeadCreateInput,
  leadCreateSchema,
  normalizeHeader,
  normalizePhone,
  type OwnerCreateInput,
  ownerCreateSchema,
  type PropertyCreateInput,
  propertyCreateSchema,
} from '@inmobiliaria/contracts'
import { collectRow, spanishIssue, textOf, zodRowErrors } from './rows'

/*
 * Una fila → la entrada de CREAR propiedad / propietario / lead, validada con el MISMO
 * contrato del alta manual (`propertyCreateSchema`, `ownerCreateSchema`, `leadCreateSchema`) y
 * las mismas reglas del formulario (venta → precio > 0; arriendo → canon > 0). `provided` = los
 * campos que la fila TRAE (en el modo "actualizar" solo esos cambian).
 */

export type RowResult<T> =
  | { ok: true; row: number; data: T; provided: ReadonlySet<string> }
  | { ok: false; row: number; errors: ImportRowError[] }

export interface PropertyRowData {
  input: PropertyCreateInput
  /** Celular del propietario a enlazar (E.164) o null. */
  ownerPhone: string | null
  /** Clave de duplicado: código o título+dirección+ciudad (null = sin clave). */
  key: string | null
}

export interface OwnerRowData {
  input: OwnerCreateInput
  key: string
}

export interface LeadRowData {
  input: Omit<LeadCreateInput, 'dataAuthorization'>
  assignedToEmail: string | null
  phoneKey: string
  emailKey: string | null
}

const parseOpts = { error: (iss: Parameters<typeof spanishIssue>[0]) => spanishIssue(iss) }
const first = (path: readonly PropertyKey[]) => (typeof path[0] === 'string' ? path[0] : null)

const AMENITY_KEYS = new Map(
  Object.entries(AMENITY_LABELS).flatMap(([key, label]) => [
    [normalizeHeader(label), key],
    [normalizeHeader(key), key],
  ]),
)

/** Clave de duplicado de una propiedad sin código: título + dirección + ciudad. */
export function propertyTextKey(title: string, address: string, city: string): string | null {
  if (address.trim() === '') return null
  return `tac:${normalizeHeader(title)}|${normalizeHeader(address)}|${normalizeHeader(city)}`
}

export function buildPropertyRow(
  mapping: ImportMapping,
  row: number,
  cells: readonly string[],
): RowResult<PropertyRowData> {
  const { values, errors } = collectRow('properties', mapping, row, cells)
  const provided = new Set(Object.keys(values))
  const price = typeof values.price === 'number' ? values.price : undefined
  const rent = typeof values.rentPrice === 'number' ? values.rentPrice : undefined
  const op =
    (values.operation as string | undefined) ??
    (price && rent ? 'both' : rent && !price ? 'rent' : 'sale')
  const isForSale = op === 'sale' || op === 'both'
  const isForRent = op === 'rent' || op === 'both'
  const { operation: _op, ownerPhone: _owner, amenities, propertyCode, ...rest } = values
  const candidate = {
    ...rest,
    ...(typeof propertyCode === 'string' ? { propertyCode: propertyCode.toUpperCase() } : {}),
    ...(Array.isArray(amenities)
      ? {
          amenities: amenities.map(
            (a) => AMENITY_KEYS.get(normalizeHeader(String(a))) ?? String(a).slice(0, 60),
          ),
        }
      : {}),
    operationType: op === 'rent' ? 'rent' : 'sale',
    isForSale,
    isForRent,
    // Arriendo sin venta: el precio de venta queda en 0 (igual que el formulario).
    price: price ?? 0,
  }
  if ('operation' in values || 'price' in values || 'rentPrice' in values) {
    provided.add('operationType')
    provided.add('isForSale')
    provided.add('isForRent')
  }
  provided.delete('operation')
  provided.delete('ownerPhone')
  const parsed = propertyCreateSchema.safeParse(candidate, parseOpts)
  if (!parsed.success) errors.push(...zodRowErrors('properties', row, parsed.error.issues, first))
  if (isForSale && !(price && price > 0)) {
    errors.push({ row, field: 'price', message: 'Precio de venta: ingresa el precio de venta' })
  }
  if (isForRent && !(rent && rent > 0)) {
    errors.push({ row, field: 'rentPrice', message: 'Canon de arriendo: ingresa el canon' })
  }
  let ownerPhone: string | null = null
  const rawOwner = textOf(values, 'ownerPhone')
  if (rawOwner) {
    ownerPhone = normalizePhone(rawOwner)
    if (!ownerPhone) {
      errors.push({ row, field: 'ownerPhone', message: 'Celular del propietario: número inválido' })
    }
  }
  if (errors.length > 0 || !parsed.success) return { ok: false, row, errors }
  const input = parsed.data
  const key = input.propertyCode
    ? `code:${input.propertyCode}`
    : propertyTextKey(input.title, input.address, input.city)
  return { ok: true, row, provided, data: { input, ownerPhone, key } }
}

export function buildOwnerRow(
  mapping: ImportMapping,
  row: number,
  cells: readonly string[],
): RowResult<OwnerRowData> {
  const { values, errors } = collectRow('owners', mapping, row, cells)
  const provided = new Set(Object.keys(values))
  const { contactPhones, ...rest } = values
  const candidate = {
    ...rest,
    ...(Array.isArray(contactPhones)
      ? { contactPhones: contactPhones.map((phone) => ({ label: 'Otro', phone })) }
      : {}),
  }
  const parsed = ownerCreateSchema.safeParse(candidate, parseOpts)
  if (!parsed.success) errors.push(...zodRowErrors('owners', row, parsed.error.issues, first))
  if (errors.length > 0 || !parsed.success) return { ok: false, row, errors }
  // Teléfonos adicionales sin repetir (regla del alta manual).
  const seen = new Set([parsed.data.phone])
  const extra = parsed.data.contactPhones.filter((c) => !seen.has(c.phone) && seen.add(c.phone))
  return {
    ok: true,
    row,
    provided,
    data: { input: { ...parsed.data, contactPhones: extra }, key: parsed.data.phone },
  }
}

const LEAD_PREFERENCE_FIELDS: Record<string, string> = {
  operation_type: 'prefOperation',
  property_type: 'prefPropertyTypes',
  budget_min: 'prefBudgetMin',
  budget_max: 'prefBudgetMax',
  bedrooms_min: 'prefBedroomsMin',
  zones: 'prefZones',
  city: 'prefCity',
}

const leadFieldOf = (path: readonly PropertyKey[]) =>
  path[0] === 'preferences' && typeof path[1] === 'string'
    ? (LEAD_PREFERENCE_FIELDS[path[1]] ?? null)
    : first(path)

export function buildLeadRow(
  mapping: ImportMapping,
  row: number,
  cells: readonly string[],
): RowResult<LeadRowData> {
  const { values, errors } = collectRow('leads', mapping, row, cells)
  const provided = new Set(Object.keys(values))
  const preferences: Record<string, unknown> = {}
  for (const [prefKey, fieldKey] of Object.entries(LEAD_PREFERENCE_FIELDS)) {
    if (fieldKey in values) preferences[prefKey] = values[fieldKey]
    provided.delete(fieldKey)
  }
  if (Object.keys(preferences).length > 0) provided.add('preferences')
  const { assignedToEmail, ...rest } = values
  provided.delete('assignedToEmail')
  if (typeof assignedToEmail === 'string') provided.add('assignedTo')
  const base = Object.fromEntries(
    Object.entries(rest).filter(([k]) => !Object.values(LEAD_PREFERENCE_FIELDS).includes(k)),
  )
  const parsed = leadCreateSchema.safeParse(
    { ...base, preferences, dataAuthorization: true },
    parseOpts,
  )
  if (!parsed.success) errors.push(...zodRowErrors('leads', row, parsed.error.issues, leadFieldOf))
  const budget = parsed.success ? parsed.data.preferences : undefined
  if (budget?.budget_min && budget.budget_max && budget.budget_min > budget.budget_max) {
    errors.push({
      row,
      field: 'prefBudgetMin',
      message: 'Presupuesto mínimo: no puede ser mayor que el máximo',
    })
  }
  if (errors.length > 0 || !parsed.success) return { ok: false, row, errors }
  const { dataAuthorization: _auth, ...input } = parsed.data
  return {
    ok: true,
    row,
    provided,
    data: {
      input,
      assignedToEmail: typeof assignedToEmail === 'string' ? assignedToEmail : null,
      phoneKey: input.phone,
      emailKey: input.email ?? null,
    },
  }
}
