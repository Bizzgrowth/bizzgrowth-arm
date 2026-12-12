/*
 * Formateadores de presentación compartidos por propiedades, propietarios, leads y citas.
 * Todo en es-CO; las fechas se muestran en la zona del tenant (sesión; America/Bogota por defecto).
 */

/**
 * Zona horaria con la que se muestran fechas y se agendan citas: la del tenant (llega en la
 * sesión, `tenant.timezone`) o America/Bogota. Es un enlace vivo de ES modules: quien lo
 * lea en el momento de formatear (p. ej. parámetros por defecto `tz = APP_TIMEZONE`) obtiene
 * siempre el valor vigente. Solo `setAppTimezone` lo cambia.
 */
export let APP_TIMEZONE = 'America/Bogota'

/** Fija la zona del tenant (ignora valores que el navegador no reconoce). */
export function setAppTimezone(tz: string | null | undefined): void {
  if (!tz || tz === APP_TIMEZONE) return
  try {
    new Intl.DateTimeFormat('es-CO', { timeZone: tz })
  } catch {
    return
  }
  APP_TIMEZONE = tz
  zoned.clear()
}

const zoned = new Map<string, Intl.DateTimeFormat>()
/** Formateador es-CO en la zona vigente (cacheado por opciones + zona). */
function zonedFmt(name: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const k = `${name}|${APP_TIMEZONE}`
  let f = zoned.get(k)
  if (!f) {
    f = new Intl.DateTimeFormat('es-CO', { ...opts, timeZone: APP_TIMEZONE })
    zoned.set(k, f)
  }
  return f
}

const copFormatter = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
})

/** `780000000` → `$ 780.000.000`. */
export function formatCOP(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  return copFormatter.format(value).replace(/ /g, ' ')
}

/** Precio corto para tarjetas: `$780 M`, `$1.450 M`, `$2,3 M`. */
export function formatCOPShort(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  if (value >= 1_000_000) {
    const millions = value / 1_000_000
    const digits = millions >= 100 || Number.isInteger(millions) ? 0 : 1
    return `$${millions.toLocaleString('es-CO', { maximumFractionDigits: digits })} M`
  }
  return formatCOP(value)
}

export function formatArea(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  return `${value.toLocaleString('es-CO', { maximumFractionDigits: 1 })} m²`
}

export function formatNumber(value: number): string {
  return value.toLocaleString('es-CO')
}

const DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }
const DATE_TIME: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
}
const TIME: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }

export const formatDate = (iso: string | null | undefined) =>
  iso ? zonedFmt('date', DATE).format(new Date(iso)) : '—'
export const formatDateTime = (iso: string | null | undefined) =>
  iso ? zonedFmt('dateTime', DATE_TIME).format(new Date(iso)) : '—'
export const formatTime = (iso: string | null | undefined) =>
  iso ? zonedFmt('time', TIME).format(new Date(iso)) : '—'

const rtf = new Intl.RelativeTimeFormat('es-CO', { numeric: 'auto' })
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 86_400_000],
  ['month', 30 * 86_400_000],
  ['week', 7 * 86_400_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
]

/** "hace 3 horas", "mañana", "en 2 semanas". */
export function formatRelative(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '—'
  const diff = Date.parse(iso) - now
  for (const [unit, ms] of UNITS) {
    if (Math.abs(diff) >= ms || unit === 'minute') {
      const v = Math.round(diff / ms)
      if (unit === 'minute' && v === 0) return 'justo ahora'
      return rtf.format(v, unit)
    }
  }
  return '—'
}
