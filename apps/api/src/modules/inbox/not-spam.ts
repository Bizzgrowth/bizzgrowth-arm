import type { InboxItem } from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { leads, users } from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { clearSpam, spamStateOf } from '../messaging/spam'
import type { ConversationRow } from '../messaging/store'
import * as repo from './repo'
import { itemIn } from './service'

/*
 * «No es spam» (Bandeja, `POST /v1/conversations/:id/not-spam`, `conversations:write`):
 * quita la marca, reanuda al Empleado IA (que atiende lo pendiente), deja nota interna y
 * queda en la auditoría. `spam_cleared_at` evita que el detector lo vuelva a marcar solo. Una
 * conversación ajena o de otra inmobiliaria: el mismo 404 que una inexistente (RLS + visibilidad).
 */

const NOT_FOUND = 'Conversación'

async function leadSpamAt(tx: Tx, conv: ConversationRow & { leadId: string }) {
  const [l] = await tx
    .select({ spamAt: leads.spamAt })
    .from(leads)
    .where(and(eq(leads.id, conv.leadId), eq(leads.tenantId, conv.tenantId)))
  return l?.spamAt ?? null
}

export async function markNotSpam(
  scope: Scope,
  id: string,
  now: Date,
): Promise<{ item: InboxItem; reactivated: boolean }> {
  return scope.db.run(async (tx) => {
    // Visibilidad del rol (un asesor solo ve sus chats): 404 si no la ve.
    await itemIn(tx, scope, id, now)
    const conv = await repo.lockConversation(tx, id)
    if (!conv) throw errors.notFound(NOT_FOUND)
    const marked = conv.botPaused && conv.botPausedReason === 'spam'
    if (!marked && !(await leadSpamAt(tx, conv))) {
      throw errors.conflict('Esta conversación no está marcada como spam')
    }
    const [me] = await tx
      .select({ name: users.fullName })
      .from(users)
      .where(eq(users.id, scope.auth.userId))
    const state = spamStateOf(conv.context)
    await clearSpam(tx, {
      tenantId: scope.auth.tenant.id,
      conv,
      leadId: conv.leadId,
      now,
      by: 'team',
      why: me?.name ?? 'Una persona del equipo',
    })
    await audit(tx, scope, {
      action: 'conversation.spam_cleared',
      entity: 'conversation',
      entityId: id,
      diff: {
        leadId: conv.leadId,
        category: state?.category ?? null,
        source: state?.source ?? null,
      },
    })
    return { item: await itemIn(tx, scope, id, now), reactivated: marked }
  })
}

/**
 * «Devolver al asistente» / soltar un chat en pausa por spam = «No es spam» (lo llama
 * `releaseConversation` dentro de su transacción, que ya reanudó y avisó).
 */
export async function releasedFromSpam(
  tx: Tx,
  scope: Scope,
  conv: ConversationRow & { leadId: string },
  now: Date,
): Promise<void> {
  if (conv.botPausedReason !== 'spam') return
  await clearSpam(tx, {
    tenantId: scope.auth.tenant.id,
    conv,
    leadId: conv.leadId,
    now,
    by: 'team',
    why: 'Una persona del equipo (al devolverle el chat al Empleado IA)',
    resume: false,
  })
  await audit(tx, scope, {
    action: 'conversation.spam_cleared',
    entity: 'conversation',
    entityId: conv.id,
    diff: { leadId: conv.leadId, via: 'release' },
  })
}
