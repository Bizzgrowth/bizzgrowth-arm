import type { Deleted, LeadNote, LeadNoteInput } from '@inmobiliaria/contracts'
import { and, desc, eq } from 'drizzle-orm'
import { leadNotes, users } from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import * as repo from './repo'
import { NOT_FOUND } from './service/helpers'

/*
 * Notas del equipo de un lead: quién y cuándo. Lectura `leads:read`; escribir `leads:write`
 * (firma con el usuario de la sesión: la RLS lo exige); borrar: su autor o un administrador (la
 * RLS también). No se editan. Lead ajeno o inexistente, y nota ajena = el mismo 404.
 */

const LIST_MAX = 200

type NoteRow = typeof leadNotes.$inferSelect

const toNote = (r: NoteRow, authorAvatarUrl: string | null = null): LeadNote => ({
  id: r.id,
  leadId: r.leadId,
  body: r.body,
  authorId: r.authorId,
  authorName: r.authorName,
  authorAvatarUrl,
  createdAt: r.createdAt.toISOString(),
})

export async function listNotes(scope: Scope, leadId: string): Promise<LeadNote[]> {
  return scope.db.read(async (tx) => {
    if (!(await repo.findById(tx, leadId))) throw errors.notFound(NOT_FOUND)
    // La foto sale del usuario actual: cambiarla se refleja también en sus notas viejas.
    const rows = await tx
      .select({ note: leadNotes, avatarUrl: users.avatarUrl })
      .from(leadNotes)
      .leftJoin(users, eq(users.id, leadNotes.authorId))
      .where(eq(leadNotes.leadId, leadId))
      .orderBy(desc(leadNotes.createdAt), desc(leadNotes.id))
      .limit(LIST_MAX)
    return rows.map((r) => toNote(r.note, r.avatarUrl))
  })
}

export async function addNote(scope: Scope, leadId: string, input: LeadNoteInput) {
  return scope.db.run(async (tx) => {
    if (!(await repo.findById(tx, leadId))) throw errors.notFound(NOT_FOUND)
    const [row] = await tx
      .insert(leadNotes)
      .values({
        tenantId: scope.auth.tenant.id,
        leadId,
        authorId: scope.auth.userId,
        authorName: scope.auth.fullName,
        body: input.body,
      })
      .returning()
    if (!row) throw errors.notFound(NOT_FOUND)
    // Auditoría sin copiar el texto: solo que se escribió una nota (puede traer datos personales).
    await audit(tx, scope, {
      action: 'lead.note_added',
      entity: 'lead',
      entityId: leadId,
      diff: { noteId: row.id, length: row.body.length },
    })
    return toNote(row)
  })
}

export async function deleteNote(scope: Scope, leadId: string, noteId: string): Promise<Deleted> {
  return scope.db.run(async (tx) => {
    // La RLS solo deja borrar al autor o a un administrador: ajena = 0 filas = el mismo 404.
    const rows = await tx
      .delete(leadNotes)
      .where(and(eq(leadNotes.id, noteId), eq(leadNotes.leadId, leadId)))
      .returning({ id: leadNotes.id })
    if (rows.length === 0) throw errors.notFound('Nota')
    await audit(tx, scope, {
      action: 'lead.note_deleted',
      entity: 'lead',
      entityId: leadId,
      diff: { noteId },
    })
    return { id: noteId, deleted: true }
  })
}
