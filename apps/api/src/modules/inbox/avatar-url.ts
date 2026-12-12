import { createHash } from 'node:crypto'
import { fieldRulesFor, type UserRole } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { contactAvatars, leads } from '../../db/schema'

/*
 * URLs de la foto de perfil guardada (módulo hoja: lo usan la consulta de la lista, los
 * mapeadores, el perfil y la ruta que sirve el archivo, sin ciclos entre ellos).
 */

export const AVATAR_SIZES = ['thumb', 'full'] as const
export type AvatarSize = (typeof AVATAR_SIZES)[number]

/** Huella corta de la clave del archivo (`v` de la URL): cambia cuando cambia la foto. */
export const avatarVersion = (key: string) =>
  createHash('md5').update(key).digest('hex').slice(0, 12)

/** Lo mismo en SQL para la lista (una subconsulta por fila, índice único por lead). */
export const avatarVersionExpr = sql<string | null>`(select left(md5(a.thumb_key), 12)
  from ${contactAvatars} a where a.lead_id = ${leads.id} and a.thumb_key is not null)`

const query = (size: AvatarSize, version: string) =>
  size === 'full' ? `size=full&v=${version}` : `v=${version}`

export function avatarPath(conversationId: string, size: AvatarSize, version: string): string {
  return `/v1/inbox/${conversationId}/avatar?${query(size, version)}`
}

/** la misma foto por lead (Leads: tarjeta, lista y detalle; sin elegir conversación). */
export function leadAvatarPath(leadId: string, size: AvatarSize, version: string): string {
  return `/v1/leads/${leadId}/avatar?${query(size, version)}`
}

/** ¿El rol ve la foto? (la misma regla que oculta el teléfono: FIELD_POLICY de `conversations`). */
export const roleSeesAvatar = (role: UserRole) => !fieldRulesFor(role, 'conversations')?.avatarUrl

/**
 * ¿quien consulta ve la foto del contacto fuera de la Bandeja (Leads)? Misma regla del rol
 * y nunca las API keys (no pueden pedir el archivo: recibirían una URL inútil).
 */
export const contactPhotoVisible = (auth: { role: UserRole; apiKey?: unknown }) =>
  roleSeesAvatar(auth.role) && !auth.apiKey
