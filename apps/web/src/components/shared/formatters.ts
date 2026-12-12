import { isRedacted } from '@inmobiliaria/contracts'

/**
 * Formatos en español de Colombia (números, dinero, fechas, tamaños). Sin dependencias: Intl.
 * Los formateadores se crean una sola vez, al primer uso (crear Intl.* en cada render es costoso).
 */

const LOCALE = 'es-CO'

/** Crea el formateador la primera vez que se usa (los 8 `Intl.*` al cargar el módulo
 * costaban ~200 ms de CPU en un móvil lento al abrir el catálogo, aunque usara uno o dos). */
function lazy<T>(make: () => T): () => T {
  let value: T | undefined
  return () => {
    value ??= make()
    return value
  }
}

const integerFmt = lazy(() => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 }))
const decimalFmt = lazy(() => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 }))
const copFmt = lazy(
  () =>
    new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }),
)
const compactCopFmt = lazy(
  () =>
    new Intl.NumberFormat(LOCALE, {
      style: 'currency',
      currency: 'COP',
      notation: 'compact',
      maximumFractionDigits: 1,
      // En español los números de 4 cifras no se agrupan por defecto ("$9080 M"); en Colombia
      // se lee "$9.080 M".
      useGrouping: 'always',
    }),
)
const dateFmt = lazy(
  () => new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' }),
)
const dateTimeFmt = lazy(
  () =>
    new Intl.DateTimeFormat(LOCALE, {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }),
)
const timeFmt = lazy(() => new Intl.DateTimeFormat(LOCALE, { hour: 'numeric', minute: '2-digit' }))
const relativeFmt = lazy(() => new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' }))

export const formatInteger = (n: number) => integerFmt().format(n)
export const formatDecimal = (n: number) => decimalFmt().format(n)
export const formatMoney = (n: number) => copFmt().format(n)
/** `$9.080 M`, `$38,8 M`, `$123,5 mil M` para valores grandes en KPI. */
export const formatMoneyCompact = (n: number) => compactCopFmt().format(n)
export const formatPercent = (n: number, digits = 1) =>
  `${n >= 0 ? '+' : ''}${n.toFixed(digits).replace('.', ',')} %`

const toDate = (v: string | Date) => (typeof v === 'string' ? new Date(v) : v)

export const formatDate = (v: string | Date) => dateFmt().format(toDate(v))
export const formatDateTime = (v: string | Date) => dateTimeFmt().format(toDate(v))
export const formatTime = (v: string | Date) => timeFmt().format(toDate(v))

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
]

/** "hace 5 minutos", "ayer", "en 2 horas". */
export function formatRelative(v: string | Date, now = Date.now()): string {
  const seconds = (toDate(v).getTime() - now) / 1000
  const abs = Math.abs(seconds)
  if (abs < 45) return 'justo ahora'
  for (const [unit, size] of UNITS) {
    if (abs >= size) return relativeFmt().format(Math.round(seconds / size), unit)
  }
  return relativeFmt().format(Math.round(seconds / 60), 'minute')
}

/** 1536 → "1,5 KB"; 2147483648 → "2 GB". */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${decimalFmt().format(bytes / 1024)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${decimalFmt().format(bytes / (1024 * 1024))} MB`
  return `${decimalFmt().format(bytes / (1024 * 1024 * 1024))} GB`
}

/** +573001234567 → "+57 300 123 4567" (solo formato visual). */
export function formatPhone(phone: string | null | undefined): string {
  if (!phone) return '—'
  // Enmascarado por la API para este rol (p. ej. read_only): se muestra tal cual.
  if (isRedacted(phone)) return phone
  const m = /^\+57(\d{3})(\d{3})(\d{4})$/.exec(phone)
  return m ? `+57 ${m[1]} ${m[2]} ${m[3]}` : phone
}
