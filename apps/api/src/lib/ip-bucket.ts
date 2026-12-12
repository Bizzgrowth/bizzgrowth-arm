/*
 * CLAVE DE LOS LÍMITES POR IP (SEC-12 → SEC-47). Un cliente con IPv6 recibe un prefijo /64
 * entero (2^64 direcciones): si los límites usan la dirección tal cual, rotar dentro de su /64
 * le da cubetas nuevas sin fin (relleno de credenciales, spam de formularios, saltarse el límite
 * global). Todas las claves "por IP" pasan por aquí: la IPv4 tal cual y la IPv6 por su /64.
 */

/** Expande una IPv6 (con `::`) a sus 8 grupos de 4 dígitos hexadecimales; null si no lo es. */
function expandIpv6(ip: string): string[] | null {
  const clean = ip.replace(/^\[|\]$/g, '').split('%')[0] ?? ''
  if (!clean.includes(':')) return null
  // IPv4 embebida (`::ffff:1.2.3.4`): la parte final se pasa a dos grupos.
  const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(clean)
  let text = clean
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number) as [number, number, number, number]
    const hex = (x: number, y: number) => ((x << 8) | y).toString(16)
    text = `${clean.slice(0, v4.index)}${hex(a, b)}:${hex(c, d)}`
  }
  const [head = '', tail, ...rest] = text.split('::')
  if (rest.length) return null
  const h = head ? head.split(':') : []
  const t = tail !== undefined && tail !== '' ? tail.split(':') : []
  const fill = tail === undefined ? 0 : 8 - h.length - t.length
  if (fill < 0) return null
  const groups = [...h, ...Array<string>(fill).fill('0'), ...t]
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null
  return groups.map((g) => g.toLowerCase().padStart(4, '0'))
}

/**
 * Clave del límite por IP: la IPv4 tal cual y la IPv6 por su prefijo /64 (`2001:0db8:…::/64`).
 * Sin IP conocida, una clave común (falla cerrada: comparten el cupo).
 */
export function ipBucket(ip: string | null | undefined): string {
  const value = (ip ?? '').trim().replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '')
  if (!value || value === 'unknown') return 'unknown'
  const v6 = expandIpv6(value)
  if (!v6) return value
  return `${v6.slice(0, 4).join(':')}::/64`
}
