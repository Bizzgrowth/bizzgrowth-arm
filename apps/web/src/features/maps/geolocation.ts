/*
 * "Usar mi ubicación": posición del dispositivo con la mejor precisión razonable.
 *
 * 1. Sin contexto seguro (https) o sin API → error inmediato con explicación.
 * 2. Permiso ya denegado (Permissions API) → aviso inmediato, sin esperar al navegador.
 * 3. Alta precisión (GPS) con `watchPosition`: se queda con la MEJOR lectura y termina en cuanto
 *    baja de `goodAccuracy` m o al agotar `highTimeoutMs` (los teléfonos mejoran la lectura en
 *    los primeros segundos; la primera suele ser la de la red, de cientos de metros).
 * 4. Si el GPS no responde (interiores, GPS apagado) → respaldo de baja precisión (red/Wi-Fi),
 *    aceptando una lectura reciente en caché.
 * Sin MapLibre: entra en el chunk del formulario.
 */

export interface DevicePosition {
  lat: number
  lng: number
  /** Radio de incertidumbre en metros (95 %). */
  accuracy: number
}

export type LocateErrorCode = 'insecure' | 'unsupported' | 'denied' | 'unavailable' | 'timeout'

export const LOCATE_MESSAGES: Record<LocateErrorCode, string> = {
  insecure: 'La ubicación del dispositivo solo funciona en una conexión segura (https).',
  unsupported: 'Tu navegador no permite obtener la ubicación. Busca la dirección o usa el mapa.',
  denied:
    'Permiso de ubicación denegado. Actívalo en el navegador (ícono junto a la dirección de la página) o ubica el inmueble en el mapa.',
  unavailable:
    'No pudimos obtener tu ubicación: revisa que la ubicación o el GPS del dispositivo estén activos, o busca la dirección.',
  timeout:
    'La ubicación tardó demasiado. Inténtalo de nuevo cerca de una ventana o busca la dirección.',
}

export class LocateError extends Error {
  constructor(readonly code: LocateErrorCode) {
    super(LOCATE_MESSAGES[code])
    this.name = 'LocateError'
  }
}

export interface LocateOptions {
  /** Precisión con la que se deja de esperar (m). */
  goodAccuracy?: number
  /** Espera máxima de la lectura de alta precisión (ms). */
  highTimeoutMs?: number
  /** Espera máxima del respaldo de baja precisión (ms). */
  lowTimeoutMs?: number
  geolocation?: Geolocation
  permissions?: Pick<Permissions, 'query'>
  secure?: boolean
}

const POSITION_DENIED = 1
const POSITION_TIMEOUT = 3

const toPosition = (p: GeolocationPosition): DevicePosition => ({
  lat: p.coords.latitude,
  lng: p.coords.longitude,
  accuracy: p.coords.accuracy,
})

const codeOf = (err: GeolocationPositionError): LocateErrorCode =>
  err.code === POSITION_DENIED
    ? 'denied'
    : err.code === POSITION_TIMEOUT
      ? 'timeout'
      : 'unavailable'

async function permissionDenied(permissions?: Pick<Permissions, 'query'>): Promise<boolean> {
  if (!permissions) return false
  try {
    const status = await permissions.query({ name: 'geolocation' })
    return status.state === 'denied'
  } catch {
    // Safari antiguo no admite `geolocation` en la Permissions API: se pregunta al pedirla.
    return false
  }
}

/** Mejor lectura de alta precisión dentro del plazo (o el error si no llegó ninguna). */
function watchBest(
  geo: Geolocation,
  goodAccuracy: number,
  timeoutMs: number,
): Promise<DevicePosition> {
  return new Promise((resolve, reject) => {
    let best: DevicePosition | null = null
    let done = false
    let id: number | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (fn: () => void) => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (id !== undefined) geo.clearWatch(id)
      fn()
    }
    timer = setTimeout(() => {
      const b = best
      finish(() => (b ? resolve(b) : reject(new LocateError('timeout'))))
    }, timeoutMs)
    id = geo.watchPosition(
      (p) => {
        const pos = toPosition(p)
        if (!best || pos.accuracy < best.accuracy) best = pos
        if (pos.accuracy <= goodAccuracy) finish(() => resolve(pos))
      },
      (err) => {
        // Un error tras una lectura válida no la invalida: se usa la mejor que hubo.
        const b = best
        finish(() => (b ? resolve(b) : reject(new LocateError(codeOf(err)))))
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs },
    )
    // Si respondió de forma síncrona (caché del navegador) ya terminó sin poder limpiar.
    if (done) geo.clearWatch(id)
  })
}

function lowAccuracy(geo: Geolocation, timeoutMs: number): Promise<DevicePosition> {
  return new Promise((resolve, reject) => {
    geo.getCurrentPosition(
      (p) => resolve(toPosition(p)),
      (err) => reject(new LocateError(codeOf(err))),
      { enableHighAccuracy: false, maximumAge: 5 * 60_000, timeout: timeoutMs },
    )
  })
}

export async function locateDevice(opts: LocateOptions = {}): Promise<DevicePosition> {
  const nav = typeof navigator === 'undefined' ? undefined : navigator
  const secure = opts.secure ?? (typeof window === 'undefined' || window.isSecureContext !== false)
  if (!secure) throw new LocateError('insecure')
  const geo = opts.geolocation ?? nav?.geolocation
  if (!geo) throw new LocateError('unsupported')
  if (await permissionDenied(opts.permissions ?? nav?.permissions)) {
    throw new LocateError('denied')
  }
  try {
    return await watchBest(geo, opts.goodAccuracy ?? 30, opts.highTimeoutMs ?? 10_000)
  } catch (err) {
    if (err instanceof LocateError && err.code === 'denied') throw err
    return lowAccuracy(geo, opts.lowTimeoutMs ?? 8_000)
  }
}

/** Zoom para ver la zona de incertidumbre completa: GPS fino → calle; red/Wi-Fi → barrio. */
export function zoomForAccuracy(accuracy: number): number {
  if (accuracy <= 50) return 17
  if (accuracy <= 300) return 16
  if (accuracy <= 1500) return 14
  return 12
}
