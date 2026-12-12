import { createHash } from 'node:crypto'
import type { DeviceInfo } from '@inmobiliaria/contracts'

/**
 * Dispositivo legible a partir del user-agent (navegador y sistema; sin versiones ni huellas
 * adicionales). Se usa en la lista de sesiones, el registro de accesos y el aviso de
 * "nuevo dispositivo".
 */
export function parseDevice(userAgent: string | null | undefined): DeviceInfo {
  const ua = userAgent ?? ''
  const browser = /Edg(e|A|iOS)?\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /SamsungBrowser\//.test(ua)
        ? 'Samsung Internet'
        : /Firefox\/|FxiOS\//.test(ua)
          ? 'Firefox'
          : /Chrome\/|CriOS\//.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : ua
                ? 'Otro navegador'
                : 'Desconocido'
  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'macOS'
          : /CrOS/.test(ua)
            ? 'ChromeOS'
            : /Linux/.test(ua)
              ? 'Linux'
              : 'Sistema desconocido'
  const mobile = /Mobi|iPhone|iPod|Android.*Mobile/.test(ua)
  return { browser, os, mobile, label: `${browser} en ${os}` }
}

/**
 * Huella del dispositivo para "¿ya lo conocíamos?": familia de navegador + sistema + móvil,
 * ligada al usuario. Sin versiones (actualizar el navegador no dispara avisos).
 */
export function deviceHash(userId: string, userAgent: string | null | undefined): string {
  const d = parseDevice(userAgent)
  return createHash('sha256')
    .update(`${userId}|${d.browser}|${d.os}|${d.mobile ? 'm' : 'd'}`)
    .digest('hex')
}

/** User-agent recortado para guardar (evita cabeceras gigantes en el registro). */
export function clipUserAgent(userAgent: string | null | undefined): string | null {
  return userAgent ? userAgent.slice(0, 512) : null
}
