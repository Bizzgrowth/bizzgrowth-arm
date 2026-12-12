import { type CopilotPerson, isCopilotMemberRecognized, maskPhone } from '@inmobiliaria/contracts'
import { eq, inArray } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { copilotMembers, users } from '../../db/schema'

/*
 * Quién es cada persona en la Bandeja › Copiloto (cabecera del chat directo y autor de cada
 * pedido): nombre, celular ENMASCARADO (nunca el número entero), nivel, si su WhatsApp ya está
 * conectado y el usuario del equipo al que corresponde (con su foto de perfil). Lo lee el admin con
 * la RLS de su sesión (otra inmobiliaria no existe para él).
 */

type MemberRow = typeof copilotMembers.$inferSelect

const levelOf = (m: Pick<MemberRow, 'canEdit' | 'canQuery'>) =>
  m.canEdit ? ('edit' as const) : m.canQuery ? ('query' as const) : ('none' as const)

export function personOf(
  m: MemberRow,
  user: { name: string; avatarUrl: string | null } | null,
): CopilotPerson {
  return {
    memberId: m.id,
    name: m.name,
    phone: m.phone ? maskPhone(m.phone) : null,
    level: levelOf(m),
    status: m.status === 'excluded' ? 'excluded' : 'authorized',
    connected: isCopilotMemberRecognized({
      lid: m.lid,
      lastSeenAt: m.lastSeenAt?.toISOString() ?? null,
    }),
    user,
  }
}

/** Persona que ya se quitó del copiloto: lo que dejó en la bitácora (su historial se conserva). */
export function removedPerson(name: string | null, phone: string | null): CopilotPerson {
  return {
    memberId: null,
    name: name ?? 'Persona quitada del copiloto',
    phone: phone ? maskPhone(phone) : null,
    level: null,
    status: 'removed',
    connected: false,
    user: null,
  }
}

/** Personas del copiloto por id, con su usuario del equipo. */
export async function loadPeople(tx: Tx, ids: string[]): Promise<Map<string, CopilotPerson>> {
  const unique = [...new Set(ids)]
  if (!unique.length) return new Map()
  const rows = await tx
    .select({ m: copilotMembers, userName: users.fullName, avatarUrl: users.avatarUrl })
    .from(copilotMembers)
    .leftJoin(users, eq(users.id, copilotMembers.userId))
    .where(inArray(copilotMembers.id, unique))
  return new Map(
    rows.map((r) => [
      r.m.id,
      personOf(r.m, r.userName ? { name: r.userName, avatarUrl: r.avatarUrl ?? null } : null),
    ]),
  )
}
