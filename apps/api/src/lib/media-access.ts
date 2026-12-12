import { createHmac, timingSafeEqual } from 'node:crypto'
import { type Permission, roleHasPermission, type UserRole } from '@inmobiliaria/contracts'
import { isSafeKey } from '../integrations/storage/files'

/**
 * Quién puede leer cada archivo de `/media/*` (driver local). LISTA BLANCA: lo que no encaja en
 * ninguna regla no se sirve (404 genérico). Fuente única para la API (`routes/media.ts`) y para
 * Caddy, que sirve directo del volumen SOLO lo público (`infra/docker/Caddyfile`, bloque
 * `@media_public`): las expresiones de allí deben ser EXACTAMENTE estas (lo demuestra
 * `security/caddy-media.docker.test.ts` contra Caddy real).
 *
 *  - público: fotos/videos/pósters/miniaturas/variantes de propiedades (incl. HLS `.m3u8`/`.m4s`),
 *    logos, avatares, fotos del seed y logos de ejemplo (`placeholder/`).
 *  - privado (sesión del MISMO tenant con permiso, o URL firmada vigente): documentos, adjuntos
 *    de escalaciones, multimedia de WhatsApp y los originales de logos/avatares (editor).
 *  - nunca: originales de multimedia de propiedades (`source.*`, con EXIF/GPS), carpetas internas
 *    (`.tus`, `.tmp`) y cualquier ruta no reconocida.
 */

// Identificadores (tenant, multimedia, usuario): uuid en minúsculas (forma corta, legible en Caddy).
const UUID = '[0-9a-f-]{36}'
const IMG = '(?:webp|avif|jpg|jpeg|png)'

/** Expresiones de lo público sobre la CLAVE (sin `/media/`). Caddy usa las mismas. */
export const PUBLIC_MEDIA_PATTERNS: readonly string[] = [
  // Multimedia de propiedades procesada por el servicio `media` (subcarpetas para variantes/HLS).
  `^${UUID}/properties/${UUID}/(?:[a-z0-9_-]+/)*[a-z0-9][a-z0-9._-]*\\.(?:webp|avif|jpg|jpeg|png|mp4|m3u8|m4s)$`,
  // Logo de la inmobiliaria (resultado del editor; el original va aparte y es privado).
  `^${UUID}/branding/logo-${UUID}\\.(?:webp|png|jpg|jpeg|svg)$`,
  // Avatar de un usuario: <userId>-<uuid>.
  `^${UUID}/avatars/${UUID}-${UUID}\\.${IMG}$`,
  // Fotos del seed (y sus versiones por ancho en `seed/variants/`) y logos de ejemplo.
  `^seed/(?:variants/)?[a-z0-9][a-z0-9._-]*\\.${IMG}$`,
  `^placeholder/[a-z0-9][a-z0-9._-]*\\.${IMG}$`,
]

/**
 * Excepción dentro de lo público: originales de multimedia (`source.<ext>` en cualquier nivel,
 * sin distinguir mayúsculas). Caddy la aplica con `not path_regexp`.
 */
export const NEVER_PUBLIC_PATTERN = '(?i)(?:^|/)source\\.[^/]*$'

export type MediaAccess =
  | { kind: 'public' }
  | { kind: 'private'; permission: Permission; ownerOnly?: boolean }
  | { kind: 'denied' }

const PUBLIC_RES = PUBLIC_MEDIA_PATTERNS.map((p) => new RegExp(p))
// JavaScript no entiende `(?i)` en línea: misma expresión con la bandera.
const NEVER_RE = new RegExp(NEVER_PUBLIC_PATTERN.replace('(?i)', ''), 'i')

const PRIVATE_RULES: { re: RegExp; permission: Permission; ownerOnly?: boolean }[] = [
  { re: /^[^/]+\/documents\//, permission: 'documents:read' },
  { re: /^[^/]+\/escalations\//, permission: 'escalations:read' },
  { re: /^[^/]+\/whatsapp\//, permission: 'conversations:read' },
  { re: new RegExp(`^${UUID}/branding/logo-original-`), permission: 'settings:read' },
  // Original del avatar: solo su dueño (`<tenant>/avatars/<userId>-original-<uuid>.<ext>`).
  {
    re: new RegExp(`^${UUID}/avatars/${UUID}-original-`),
    permission: 'profile:read',
    ownerOnly: true,
  },
]

/**
 * Clasifica una clave de almacenamiento (ya decodificada, sin `/media/`). SEC-37: lo primero es
 * `isSafeKey` (sin `..`, `.`, segmentos vacíos ni caracteres raros): así una clave como
 * `<tenant>/documents/../<otro>/…` es `denied` aquí mismo, sin depender de que cada llamador
 * la valide antes (antes, una sola capa —el storage— frenaba el `..`).
 */
export function mediaAccessOf(key: string): MediaAccess {
  if (!isSafeKey(key) || NEVER_RE.test(key)) return { kind: 'denied' }
  const rule = PRIVATE_RULES.find((r) => r.re.test(key))
  if (rule) return { kind: 'private', permission: rule.permission, ownerOnly: rule.ownerOnly }
  return PUBLIC_RES.some((re) => re.test(key)) ? { kind: 'public' } : { kind: 'denied' }
}

/** ¿Puede este actor leer el archivo privado? Mismo tenant (prefijo de la clave) + permiso. */
export function actorCanReadPrivate(
  actor: { tenantId: string; userId: string; role: UserRole },
  key: string,
  access: Extract<MediaAccess, { kind: 'private' }>,
): boolean {
  if (!key.startsWith(`${actor.tenantId}/`)) return false
  if (!roleHasPermission(actor.role, access.permission)) return false
  if (access.ownerOnly && !key.startsWith(`${actor.tenantId}/avatars/${actor.userId}-`))
    return false
  return true
}

// --- URLs firmadas ---------------------------------------------------------------

export interface MediaSigner {
  /** `?exp=…&sig=…` para la clave (caducidad redondeada: la URL es estable dentro de un tramo). */
  query(key: string, nowMs?: number): string
  /** ¿Firma válida y vigente para esta clave? Comparación en tiempo constante. */
  verify(key: string, exp: string | undefined, sig: string | undefined, nowMs?: number): boolean
}

/** Límite duro de vigencia aceptada (aunque la firma sea auténtica). */
const MAX_TTL_SECONDS = 7 * 24 * 3600

/**
 * Firma HMAC-SHA-256 de `<clave>\n<exp>` con `secret`. La caducidad se redondea hacia arriba a
 * tramos de `ttl/4`: la misma clave firmada dentro de un tramo da la MISMA URL (el JSON que la
 * contiene conserva su ETag y el navegador no re-descarga el archivo), y vale entre `ttl` y
 * `1,25·ttl`.
 */
export function createMediaSigner(secret: string, ttlSeconds: number): MediaSigner {
  const step = Math.max(60, Math.floor(ttlSeconds / 4))
  const mac = (key: string, exp: number) =>
    createHmac('sha256', secret).update(`${key}\n${exp}`).digest('base64url')
  return {
    query(key, nowMs = Date.now()) {
      const now = Math.floor(nowMs / 1000)
      const exp = Math.ceil((now + ttlSeconds) / step) * step
      return `exp=${exp}&sig=${mac(key, exp)}`
    },
    verify(key, expRaw, sig, nowMs = Date.now()) {
      if (!expRaw || !sig || !/^\d{1,12}$/.test(expRaw) || !/^[A-Za-z0-9_-]{43}$/.test(sig)) {
        return false
      }
      const exp = Number(expRaw)
      const now = Math.floor(nowMs / 1000)
      if (exp <= now || exp - now > MAX_TTL_SECONDS) return false
      const expected = Buffer.from(mac(key, exp))
      const given = Buffer.from(sig)
      return expected.length === given.length && timingSafeEqual(expected, given)
    },
  }
}

/**
 * Secreto de las URLs firmadas: `MEDIA_URL_SECRET` o, si no está, uno derivado de
 * `BETTER_AUTH_SECRET` (etiqueta propia: no es el mismo valor que firma las sesiones).
 */
export function mediaSigningSecret(env: {
  MEDIA_URL_SECRET?: string
  BETTER_AUTH_SECRET: string
}): string {
  return (
    env.MEDIA_URL_SECRET ??
    createHmac('sha256', env.BETTER_AUTH_SECRET).update('inmobiliaria:media-url:v1').digest('hex')
  )
}

/**
 * URLs de `/media/…` dentro de un JSON (valor de cadena completo, relativo o absoluto, con o
 * sin el prefijo `/api` del proxy). Las que ya llevan `?` no se tocan.
 */
const MEDIA_URL_IN_JSON =
  /"((?:https?:\/\/[^"/\s]+)?(?:\/api)?\/media\/)([A-Za-z0-9][A-Za-z0-9._/-]{0,511})"/g

/**
 * Añade la firma a las URLs de archivos PRIVADOS que el actor puede leer. Las que no puede leer
 * quedan igual (sin firma → 404 al pedirlas): nunca se firma algo ajeno.
 */
export function signPrivateMediaInJson(
  json: string,
  signer: MediaSigner,
  actor: { tenantId: string; userId: string; role: UserRole },
  nowMs?: number,
): string {
  if (!json.includes('/media/')) return json
  return json.replace(MEDIA_URL_IN_JSON, (whole, prefix: string, key: string) => {
    const access = mediaAccessOf(key)
    if (access.kind !== 'private' || !actorCanReadPrivate(actor, key, access)) return whole
    return `"${prefix}${key}?${signer.query(key, nowMs)}"`
  })
}
