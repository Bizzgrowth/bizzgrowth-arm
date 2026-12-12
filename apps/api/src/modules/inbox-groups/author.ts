import { createHash } from 'node:crypto'
import { and, eq, inArray, or } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { copilotMembers, users } from '../../db/schema'
import {
  lidFromJid,
  phoneFromPnJid,
  type WhatsappIdentity,
} from '../../integrations/whatsapp/identity'

/*
 * Autor de cada mensaje de un GRUPO (`messages.author`, jsonb). Se guarda lo que dice
 * WhatsApp (celular y/o LID, nombre del perfil) y, si es alguien del equipo, la persona del
 * copiloto (`copilot_members`) y su usuario. El nombre que se MUESTRA se resuelve al leer
 * (`decorate.ts`): usuario del equipo → persona del copiloto → nombre de WhatsApp.
 */

/** Lo guardado en `messages.author`. */
export interface StoredAuthor {
  /** Clave opaca y estable del participante (no es el celular). */
  key: string
  phone: string | null
  lid: string | null
  pushName: string | null
  memberId: string | null
  userId: string | null
  /** Lo envió la línea (fromMe: avisos, copiloto, el celular o la plataforma). */
  line: boolean
}

/** Clave opaca de un participante: preferiblemente por LID (estable en grupos), si no por celular. */
export function participantKey(id: { phone: string | null; lid: string | null }): string {
  const raw = id.lid ? `lid:${id.lid}` : id.phone ? `tel:${id.phone.replace(/\D/g, '')}` : 'anon'
  return `p${createHash('sha256').update(raw).digest('hex').slice(0, 20)}`
}

/** Clave del participante a partir de su JID (reacciones: `…@lid` o `…@s.whatsapp.net`). */
export function participantKeyOfJid(jid: string): string {
  return participantKey({ phone: phoneFromPnJid(jid), lid: lidFromJid(jid) })
}

export const LINE_AUTHOR_KEY = 'linea'

/** JID del participante para citarlo en el grupo (LID preferido; null si es la línea o anónimo). */
export function participantJid(a: StoredAuthor | null): string | null {
  if (!a || a.line) return null
  if (a.lid) return `${a.lid}@lid`
  const digits = a.phone?.replace(/\D/g, '')
  return digits ? `${digits}@s.whatsapp.net` : null
}

/** Lee `messages.author` (jsonb) con tolerancia: lo que no cuadra se ignora. */
export function readAuthor(raw: unknown): StoredAuthor | null {
  if (!raw || typeof raw !== 'object') return null
  const a = raw as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null)
  const key = str(a.key)
  if (!key) return null
  return {
    key,
    phone: str(a.phone),
    lid: str(a.lid),
    pushName: str(a.pushName),
    memberId: str(a.memberId),
    userId: str(a.userId),
    line: a.line === true,
  }
}

/**
 * Autor de un participante: si su celular o LID es el de una persona del copiloto de ESTA
 * inmobiliaria, se anota (con su usuario vinculado). Nunca se crea nada. Se lee como sistema
 * (`copilot_members` solo la ve el administrador), filtrando SIEMPRE por la inmobiliaria.
 */
export async function resolveAuthor(
  deps: Pick<AppDeps, 'data'>,
  tenantId: string,
  id: Pick<WhatsappIdentity, 'phone' | 'lid'>,
  pushName: string | null,
): Promise<StoredAuthor> {
  const conds = [
    ...(id.phone ? [eq(copilotMembers.phone, id.phone)] : []),
    ...(id.lid ? [eq(copilotMembers.lid, id.lid)] : []),
  ]
  const [member] = conds.length
    ? await deps.data.withSystem(
        (tx) =>
          tx
            .select({ id: copilotMembers.id, userId: copilotMembers.userId })
            .from(copilotMembers)
            .where(and(eq(copilotMembers.tenantId, tenantId), or(...conds)))
            .orderBy(copilotMembers.createdAt)
            .limit(1),
        { readOnly: true },
      )
    : []
  return {
    key: participantKey(id),
    phone: id.phone,
    lid: id.lid,
    pushName: pushName?.trim().slice(0, 80) || null,
    memberId: member?.id ?? null,
    userId: member?.userId ?? null,
    line: false,
  }
}

/** Autor «la línea» (mensajes propios en el grupo). */
export const lineAuthor = (userId: string | null = null): StoredAuthor => ({
  key: LINE_AUTHOR_KEY,
  phone: null,
  lid: null,
  pushName: null,
  memberId: null,
  userId,
  line: true,
})

/**
 * Nombres para mostrar: usuarios del equipo y personas del copiloto (una consulta por tipo, con
 * la RLS de quien mira: lo que no ve, no se nombra).
 */
export async function authorNames(
  tx: Tx,
  authors: readonly StoredAuthor[],
): Promise<{ users: Map<string, string>; members: Map<string, string> }> {
  const userIds = [...new Set(authors.flatMap((a) => (a.userId ? [a.userId] : [])))]
  const memberIds = [...new Set(authors.flatMap((a) => (a.memberId ? [a.memberId] : [])))]
  const [u, m] = await Promise.all([
    userIds.length
      ? tx
          .select({ id: users.id, name: users.fullName })
          .from(users)
          .where(inArray(users.id, userIds))
      : Promise.resolve([]),
    memberIds.length
      ? tx
          .select({ id: copilotMembers.id, name: copilotMembers.name })
          .from(copilotMembers)
          .where(inArray(copilotMembers.id, memberIds))
      : Promise.resolve([]),
  ])
  return {
    users: new Map(u.map((r) => [r.id, r.name])),
    members: new Map(m.map((r) => [r.id, r.name])),
  }
}

/** Nombre visible del autor (null = sin nombre: la web muestra el celular). */
export function authorDisplayName(
  a: StoredAuthor,
  names: { users: Map<string, string>; members: Map<string, string> },
): string | null {
  return (
    (a.userId ? names.users.get(a.userId) : undefined) ??
    (a.memberId ? names.members.get(a.memberId) : undefined) ??
    a.pushName
  )
}
