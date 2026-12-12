/*
 * Atajos de los conectores para pedir el mínimo de datos: proveedores de correo conocidos
 * (llenan servidor y puerto) y limpieza de los ids de Notion (se acepta el enlace completo).
 */

export type SmtpPreset = {
  id: string
  label: string
  host: string
  port: number
  /** Usuario fijo del proveedor (SendGrid usa `apikey`; el resto, tu correo). */
  user?: string
  hint?: string
}

/** Servidores SMTP públicos de los proveedores más usados (datos oficiales de cada uno). */
export const SMTP_PRESETS: readonly SmtpPreset[] = [
  {
    id: 'gmail',
    label: 'Gmail / Google Workspace',
    host: 'smtp.gmail.com',
    port: 587,
    hint: 'Usa una contraseña de aplicación de tu cuenta de Google (requiere verificación en dos pasos).',
  },
  {
    id: 'microsoft',
    label: 'Microsoft 365 / Outlook',
    host: 'smtp.office365.com',
    port: 587,
    hint: 'Tu cuenta debe tener habilitado el envío SMTP autenticado.',
  },
  { id: 'zoho', label: 'Zoho Mail', host: 'smtp.zoho.com', port: 587 },
  { id: 'hostinger', label: 'Hostinger', host: 'smtp.hostinger.com', port: 465 },
  {
    id: 'sendgrid',
    label: 'SendGrid',
    host: 'smtp.sendgrid.net',
    port: 587,
    user: 'apikey',
    hint: 'El usuario es la palabra «apikey» y la contraseña, tu API key de SendGrid.',
  },
]

/** Proveedor que corresponde a un servidor guardado (para marcarlo al editar). */
export function smtpPresetFor(host: unknown): SmtpPreset | undefined {
  return typeof host === 'string'
    ? SMTP_PRESETS.find((p) => p.host === host.trim().toLowerCase())
    : undefined
}

const HEX32 = /[0-9a-f]{32}/gi
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

/**
 * Id de una base de Notion a partir de lo que pegue el usuario: el enlace
 * (`https://www.notion.so/equipo/Propiedades-1a2b…?v=…`), el id con guiones o sin ellos.
 * Si no reconoce un id, devuelve el texto tal cual (el contrato lo valida).
 */
export function notionIdFrom(raw: string): string {
  const value = raw.trim()
  const path = value.split(/[?#]/)[0] ?? value
  const uuid = path.match(UUID)?.[0]
  if (uuid) return uuid.toLowerCase()
  const ids = path.match(HEX32)
  return ids?.length ? (ids.at(-1) ?? value).toLowerCase() : value
}
