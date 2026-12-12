import { and, eq } from 'drizzle-orm'
import { conversations, excludedContacts } from '../../db/schema'
import { emitDomainEvent } from '../../lib/domain-events'
import type { ResolvedChannel } from '../whatsapp/channels'
import type { NotifierDeps } from './notifier'
import { botCtx, findLeadByIdentity, logStep, setBotPaused } from './store'

/*
 * Comandos `#ia` (antes `#bot`, que ya no es comando y llega como texto normal) que la dueña
 * escribe desde el WhatsApp del negocio en el chat del cliente (llegan con fromMe=true; solo
 * Evolution, que ve los mensajes propios):
 *   #ia off | #ia pausar   → pausa MANUAL (la auto-despausa no la reactiva)
 *   #ia on  | #ia activar  → reactiva
 *   #ia excluir / #ia incluir → lista de exclusión del tenant
 */

export const BOT_COMMANDS: Record<string, 'pause' | 'resume' | 'exclude' | 'include'> = {
  '#ia off': 'pause',
  '#ia on': 'resume',
  '#ia pausar': 'pause',
  '#ia activar': 'resume',
  '#ia excluir': 'exclude',
  '#ia incluir': 'include',
}

/** ¿Es un comando del equipo (`#ia …`)? Lo que no lo es sigue el camino de un mensaje propio. */
export function isTeamCommand(text: string): boolean {
  return /^#ia(\s|$)/i.test(text.trim())
}

export async function handleBotCommand(
  deps: NotifierDeps,
  channel: ResolvedChannel | null,
  args: {
    tenantId: string
    phone: string
    replyTo: string
    text: string
    /** Id del mensaje `#ia …` en el proveedor (se borra para todos: el cliente no lo ve). */
    messageId?: string | null
  },
): Promise<boolean> {
  const action = BOT_COMMANDS[args.text.trim().toLowerCase()]
  if (!action) return false
  const { tenantId, phone } = args
  const reply = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    if (action === 'exclude') {
      await tx
        .insert(excludedContacts)
        .values({ tenantId, phone, reason: 'Excluido por comando desde WhatsApp' })
        .onConflictDoNothing()
      return '🚫 Contacto excluido. El Empleado IA ya no responderá a este número.'
    }
    if (action === 'include') {
      await tx
        .delete(excludedContacts)
        .where(and(eq(excludedContacts.tenantId, tenantId), eq(excludedContacts.phone, phone)))
      return '✅ Contacto reincluido. El Empleado IA volverá a responder a este número.'
    }
    // el chat puede ser de un cliente con el número oculto (`…@lid`): teléfono, LID o alias.
    const lead = (await findLeadByIdentity(tx, tenantId, { channel: 'whatsapp', phone }))?.lead
    if (!lead) return '🤖 No encuentro una conversación con este contacto todavía.'
    const convs = await tx
      .select()
      .from(conversations)
      .where(and(eq(conversations.leadId, lead.id), eq(conversations.status, 'active')))
    for (const conv of convs)
      await setBotPaused(tx, conv, action === 'pause', action === 'pause' ? 'manual' : null)
    const conversationId = convs[0]?.id ?? null
    if (action === 'pause') {
      await emitDomainEvent(tx, tenantId, 'lead.bot_paused', {
        leadId: lead.id,
        conversationId,
        reason: 'manual',
      })
      return '🤖 Empleado IA en pausa para esta conversación. Escribe *#ia on* para reactivarlo.'
    }
    await emitDomainEvent(tx, tenantId, 'lead.bot_unpaused', {
      leadId: lead.id,
      conversationId,
      by: 'team',
    })
    return '🤖 Empleado IA reactivado para esta conversación.'
  })
  // El comando se escribe DESDE EL CELULAR EN EL CHAT DEL CLIENTE. Antes se le
  // contestaba ahí mismo («🤖 Empleado IA reactivado…»): el CLIENTE veía un mensaje interno y el
  // eco de esa confirmación contaba como respuesta de una persona y volvía a pausar. Ahora no se
  // le envía nada al cliente; el `#ia …` se borra para todos y el resultado queda en el monitor
  // (el interruptor del CRM cambia en vivo por los eventos de arriba).
  await logStep(deps, {
    tenantId,
    step: 'bot_command',
    status: 'ok',
    phone,
    details: { action, result: reply },
  })
  if (channel?.provider.deleteForEveryone && args.messageId) {
    await channel.provider
      .deleteForEveryone(args.replyTo, { id: args.messageId, fromMe: true })
      .catch(() => null)
  }
  return true
}
