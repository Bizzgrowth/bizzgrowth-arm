import type { IntegrationKind } from '@inmobiliaria/contracts'

/*
 * ¿Qué le falta a una integración para usarse? Lo usa el estado (`configured`) y "Probar
 * conexión", que en vez de un seco "No configurada" dice QUÉ dato falta, con el mismo nombre que
 * tiene el campo en el panel (Configuración › Integraciones).
 */

type Need = {
  label: string
  ok: (c: Record<string, unknown>, s: Record<string, string>) => unknown
}

const cfg = (key: string, label: string): Need => ({ label, ok: (c) => c[key] })
const sec = (key: string, label: string): Need => ({ label, ok: (_c, s) => s[key] })

const NEEDS: Record<IntegrationKind, Need[]> = {
  wasi: [cfg('id_company', 'el ID de compañía'), sec('token', 'el token de Wasi')],
  notion: [
    cfg('database_id', 'el ID de la base «Propiedades»'),
    cfg('owners_database_id', 'el ID de la base «Propietarios»'),
    sec('token', 'el token de integración'),
  ],
  stripe: [sec('secret_key', 'la clave secreta')],
  email: [cfg('host', 'el servidor SMTP'), cfg('from', 'el remitente')],
  twilio: [cfg('account_sid', 'el Account SID'), sec('auth_token', 'el Auth token')],
  meta_app: [cfg('app_id', 'el App ID'), sec('app_secret', 'el secreto de la app')],
  elevenlabs: [sec('api_key', 'la clave de ElevenLabs')],
}

/** Datos que faltan (en el orden del panel); vacío = tiene todo lo necesario. */
export function missingFor(
  kind: IntegrationKind,
  config: Record<string, unknown>,
  secrets: Record<string, string>,
): string[] {
  return NEEDS[kind].filter((n) => !n.ok(config, secrets)).map((n) => n.label)
}

const joinEs = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} y ${items.at(-1)}`

/** Mensaje de "Probar conexión" cuando la integración aún no se puede usar. */
export function notReadyMessage(
  kind: IntegrationKind,
  row: {
    enabled: boolean
    config: Record<string, unknown>
    secrets: Record<string, string>
  } | null,
): string {
  if (!row) return 'No configurada: pulsa «Conectar» y completa sus datos'
  const missing = missingFor(kind, row.config, row.secrets)
  if (missing.length) return `No configurada: falta ${joinEs(missing)}`
  return 'Está deshabilitada: actívala con el interruptor para usarla'
}
