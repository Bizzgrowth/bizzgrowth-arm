import { lookup as dnsLookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'

/*
 * Protección SSRF de los webhooks salientes (OWASP ASVS V12.6 / "Server Side Request Forgery").
 * Un admin del tenant elige la URL: sin estos controles podría hacer que el servidor llame a la
 * red interna (Postgres, Photon, Caddy…), a 127.0.0.1 o a los metadatos de la nube
 * (169.254.169.254) y leer la respuesta en el registro de entregas.
 *
 *  1. Al guardar: URL https (http solo con `allowLocal` en desarrollo), sin usuario/clave, sin
 *     nombres internos (`localhost`, `*.local`, `*.internal`, nombres sin punto…) y, si el host
 *     es una IP literal, que sea pública. Además se resuelve el DNS y TODAS las direcciones
 *     deben ser públicas.
 *  2. En CADA envío: se vuelve a resolver y validar, y la conexión se hace a la IP validada
 *     (lookup fijado en `sender.ts`): un DNS que cambia entre la validación y la conexión
 *     (DNS rebinding) no sirve.
 *  3. Nunca se siguen redirecciones (un 30x cuenta como fallo).
 */

export class UnsafeWebhookTargetError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnsafeWebhookTargetError'
  }
}

export interface TargetPolicy {
  /** Desarrollo: permite `http://` y loopback (nunca redes privadas, link-local ni metadatos). */
  allowLocal: boolean
}

/** Rangos no públicos (IANA special-purpose registries, IPv4 e IPv6). */
// Las IPv4 mapeadas en IPv6 (`::ffff:a.b.c.d`) se extraen y validan como IPv4 (`mappedIpv4`): no se
// añade `::ffff:0:0/96` porque BlockList también compara las IPv4 contra esa regla.
const BLOCKED = new BlockList()
for (const [net, prefix] of [
  ['0.0.0.0', 8], // "esta red"
  ['10.0.0.0', 8], // privada
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local (metadatos de nube: 169.254.169.254)
  ['172.16.0.0', 12], // privada (redes de Docker)
  ['192.0.0.0', 24], // asignaciones IETF
  ['192.0.2.0', 24], // documentación
  ['192.88.99.0', 24], // relay 6to4
  ['192.168.0.0', 16], // privada
  ['198.18.0.0', 15], // pruebas de rendimiento
  ['198.51.100.0', 24], // documentación
  ['203.0.113.0', 24], // documentación
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reservada + broadcast
] as const) {
  BLOCKED.addSubnet(net, prefix, 'ipv4')
}
for (const [net, prefix] of [
  ['::', 128], // no especificada
  ['::1', 128], // loopback
  ['64:ff9b::', 96], // NAT64
  ['64:ff9b:1::', 48], // NAT64 local
  ['100::', 64], // descarte
  ['2001::', 23], // asignaciones IETF (Teredo, ORCHID…)
  ['2001:db8::', 32], // documentación
  ['2002::', 16], // 6to4
  ['fc00::', 7], // ULA (privada)
  ['fe80::', 10], // link-local
  ['fec0::', 10], // site-local (obsoleta)
  ['ff00::', 8], // multicast
] as const) {
  BLOCKED.addSubnet(net, prefix, 'ipv6')
}

const LOOPBACK = new BlockList()
LOOPBACK.addSubnet('127.0.0.0', 8, 'ipv4')
LOOPBACK.addAddress('::1', 'ipv6')

/** IPv4 embebida en una IPv6 mapeada (`::ffff:10.0.0.1` o `::ffff:a00:1`). */
function mappedIpv4(ip: string): string | null {
  const m = /^::ffff:(.+)$/i.exec(ip)
  if (!m?.[1]) return null
  if (isIP(m[1]) === 4) return m[1]
  const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(m[1])
  if (!hex?.[1] || !hex[2]) return null
  const hi = Number.parseInt(hex[1], 16)
  const lo = Number.parseInt(hex[2], 16)
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.')
}

/** ¿La dirección es loopback? */
export function isLoopbackAddress(ip: string): boolean {
  const v4 = mappedIpv4(ip)
  if (v4) return LOOPBACK.check(v4, 'ipv4')
  const family = isIP(ip)
  if (family === 0) return false
  return LOOPBACK.check(ip, family === 4 ? 'ipv4' : 'ipv6')
}

/** ¿La dirección NO es pública (privada, loopback, link-local, reservada…)? */
export function isBlockedAddress(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, '').replace(/%.*$/, '')
  const v4 = mappedIpv4(clean)
  if (v4) return BLOCKED.check(v4, 'ipv4')
  const family = isIP(clean)
  if (family === 0) return true
  return BLOCKED.check(clean, family === 4 ? 'ipv4' : 'ipv6')
}

/** La dirección es aceptable como destino según la política. */
export function isAllowedAddress(ip: string, policy: TargetPolicy): boolean {
  if (!isBlockedAddress(ip)) return true
  return policy.allowLocal && isLoopbackAddress(ip)
}

const INTERNAL_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home', '.intranet']

/** Valida la forma de la URL (sin DNS). Devuelve la URL normalizada. */
export function assertWebhookUrlShape(raw: string, policy: TargetPolicy): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new UnsafeWebhookTargetError('URL inválida')
  }
  if (url.protocol !== 'https:' && !(policy.allowLocal && url.protocol === 'http:')) {
    throw new UnsafeWebhookTargetError('La URL debe usar https://')
  }
  if (url.username || url.password) {
    throw new UnsafeWebhookTargetError('La URL no puede llevar usuario ni contraseña')
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!host) throw new UnsafeWebhookTargetError('URL inválida')
  if (isIP(host)) {
    if (!isAllowedAddress(host, policy)) {
      throw new UnsafeWebhookTargetError('La URL apunta a una dirección privada o reservada')
    }
    return url
  }
  const bare = host.replace(/\.$/, '')
  if (bare === 'localhost') {
    if (policy.allowLocal) return url
    throw new UnsafeWebhookTargetError('La URL apunta a una dirección privada o reservada')
  }
  if (!bare.includes('.') || INTERNAL_SUFFIXES.some((s) => bare.endsWith(s))) {
    throw new UnsafeWebhookTargetError('Usa un dominio público (no nombres de red interna)')
  }
  return url
}

export interface ResolvedAddress {
  address: string
  family: 4 | 6
}

/** Resolución de nombres (inyectable en pruebas con `webhookNet.resolve = …`). */
export const webhookNet = {
  async resolve(hostname: string): Promise<ResolvedAddress[]> {
    const rows = await dnsLookup(hostname, { all: true, verbatim: true })
    return rows.map((r) => ({ address: r.address, family: r.family === 6 ? 6 : 4 }))
  },
}

/**
 * Resuelve el host y exige que TODAS sus direcciones estén permitidas (si una sola es privada
 * se rechaza: un atacante podría alternarlas). Devuelve las direcciones validadas.
 */
export async function resolveSafeTarget(
  hostname: string,
  policy: TargetPolicy,
): Promise<ResolvedAddress[]> {
  const host = hostname.replace(/^\[|\]$/g, '')
  const literal = isIP(host)
  if (literal) {
    if (!isAllowedAddress(host, policy)) {
      throw new UnsafeWebhookTargetError('La URL apunta a una dirección privada o reservada')
    }
    return [{ address: host, family: literal === 6 ? 6 : 4 }]
  }
  let addresses: ResolvedAddress[]
  try {
    addresses = await webhookNet.resolve(host)
  } catch {
    throw new UnsafeWebhookTargetError(`No se pudo resolver el dominio ${host}`)
  }
  if (addresses.length === 0) {
    throw new UnsafeWebhookTargetError(`No se pudo resolver el dominio ${host}`)
  }
  if (addresses.some((a) => !isAllowedAddress(a.address, policy))) {
    throw new UnsafeWebhookTargetError('El dominio resuelve a una dirección privada o reservada')
  }
  return addresses
}

/** Validación completa (forma + DNS). */
export async function assertSafeWebhookUrl(raw: string, policy: TargetPolicy): Promise<URL> {
  const url = assertWebhookUrlShape(raw, policy)
  await resolveSafeTarget(url.hostname, policy)
  return url
}

/** Política efectiva según el entorno (la excepción local nunca aplica en producción). */
export function targetPolicyFromEnv(env: {
  NODE_ENV: string
  WEBHOOKS_ALLOW_LOCAL_TARGETS: boolean
}): TargetPolicy {
  return { allowLocal: env.WEBHOOKS_ALLOW_LOCAL_TARGETS && env.NODE_ENV !== 'production' }
}
