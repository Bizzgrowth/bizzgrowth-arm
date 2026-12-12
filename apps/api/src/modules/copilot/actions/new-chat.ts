import { newChatSchema } from '@inmobiliaria/contracts'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { conversations, leads } from '../../../db/schema'
import { AppError } from '../../../lib/errors'
import { slotLabel } from '../../appointments/slot-time'
import { startNewChat } from '../../inbox/new-chat'
import { earliestAllowed, withinContactHours } from '../../messaging/contact-hours'
import type { LeadRef } from '../context'
import { bold } from '../format'
import { findLead } from './lookup'
import { type ActionCtx, type Prepared, refuse } from './types'

/*
 * (P16, ) — «dile a Laura Martínez que…» cuando Laura está en el CRM (p. ej.
 * con una cita) pero NUNCA escribió a la línea: antes «¿A cuál cliente? No encontré su chat.»,
 * aunque la IA la había identificado. Ahora se propone ABRIRLE un chat nuevo con ese mensaje, con
 * el MISMO servicio de la Bandeja › «Nuevo chat» (`startNewChat`: comprueba el número, anti-spam,
 * tope diario de chats nuevos, bloqueados y excluidos, plantilla obligatoria por la API oficial) y
 * con SÍ. Como en el panel, el chat queda tomado por quien lo inicia: exige una persona vinculada a
 * un usuario del equipo; y por ser un primer mensaje (proactivo) solo dentro de la franja de la
 * Ley 2300.
 */

/** El cliente del pedido (referencia L1… o nombre/celular) con su chat, si lo tiene. */
export async function leadForMessage(
  ctx: ActionCtx,
  params: Record<string, unknown>,
  /** Acción que se vuelve a preparar si hay varios clientes y la persona elige por número. */
  action = 'send_message',
): Promise<{ ok: true; lead: LeadRef } | { ok: false; prepared: Prepared }> {
  const ref = typeof params.lead === 'string' ? ctx.refs.L.get(params.lead) : undefined
  if (ref) return { ok: true, lead: ref }
  if (!params.lead_id && !params.lead_name && !params.lead_phone) {
    return { ok: false, prepared: refuse('¿A cuál cliente? No lo encontré.', 'not_found') }
  }
  const found = await findLead(ctx, action, params)
  if (!found.ok) return found
  const [conv] = await ctx.scope.db.read((tx) =>
    tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.leadId, found.value.id), isNull(conversations.deletedAt)))
      .orderBy(desc(conversations.updatedAt))
      .limit(1),
  )
  return {
    ok: true,
    lead: { leadId: found.value.id, conversationId: conv?.id ?? null, name: found.value.name },
  }
}

const OUT_OF_HOURS = (name: string) =>
  `Sería el primer mensaje a ${name} y estamos fuera del horario permitido para escribirle (Ley 2300). Pídemelo en horario hábil.`

const WEEK_MS = 8 * 86_400_000

/**
 * (campaña un domingo «dile a Laura…» respondía solo «fuera del horario», sin el
 * mensaje): fuera de la franja de la Ley 2300 se le muestra a la persona el mensaje YA PREPARADO y
 * desde cuándo se puede enviar, para que lo pida (o lo copie) en ese momento. No se programa ni se
 * guarda nada: el SÍ de una propuesta vence en minutos y la franja se vuelve a verificar al enviar.
 */
export function outOfHoursText(ctx: ActionCtx, why: string, text: string): string {
  const next = earliestAllowed(ctx.now, new Date(ctx.now.getTime() + WEEK_MS), {
    timeZone: ctx.timezone,
  })
  return [
    `${why} (Ley 2300). Te lo dejo listo:`,
    `«${text}»`,
    next
      ? `Pídemelo desde el ${slotLabel(next, ctx.timezone)} y se lo envío.`
      : 'Pídemelo en horario hábil y se lo envío.',
  ].join('\n')
}

/** Propuesta: abrirle un chat nuevo a un cliente que nunca escribió y enviarle el mensaje. */
export async function prepareNewChat(
  ctx: ActionCtx,
  lead: LeadRef,
  text: string,
): Promise<Prepared> {
  const name = bold(lead.name ?? 'el cliente')
  if (!ctx.scope.teamUser) {
    return refuse(
      `${name} todavía no tiene chat con la línea (nunca nos ha escrito). Abrirle uno nuevo lo hace una persona del equipo con su usuario: un administrador debe vincular tu WhatsApp a tu usuario en la plataforma, o ábrelo tú desde la Bandeja › Nuevo chat.`,
      'permission',
    )
  }
  const [row] = await ctx.scope.db.read((tx) =>
    tx.select({ phone: leads.phone }).from(leads).where(eq(leads.id, lead.leadId)),
  )
  if (!row?.phone) {
    return refuse(
      `${name} todavía no tiene chat con la línea y no tiene celular registrado: no le puedo escribir. Agrégale el celular en Leads y vuelve a pedírmelo.`,
      'validation',
    )
  }
  if (!text) return refuse(`¿Qué le escribo a ${name}?`)
  if (!withinContactHours(ctx.now, { timeZone: ctx.timezone })) {
    return refuse(
      outOfHoursText(
        ctx,
        `Sería el primer mensaje a ${name} y ahora estamos fuera del horario permitido para escribirle`,
        text,
      ),
      'contact_hours',
    )
  }
  return {
    ok: true,
    op: {
      kind: 'send_message',
      payload: { newChat: true, leadId: lead.leadId, phone: row.phone, leadName: lead.name, text },
      summary: [
        `💬 ${name} todavía no tiene chat con la línea (nunca nos ha escrito). Le abro un chat nuevo a tu nombre y le envío:`,
        `«${text}»`,
        '(Si la línea es la de la API oficial de WhatsApp, el primer mensaje sale con la plantilla aprobada para iniciar chats.)',
      ],
    },
  }
}

/** Con el SÍ: el mismo «Nuevo chat» de la Bandeja (vuelve a verificar todo). */
export async function executeNewChat(ctx: ActionCtx, p: Record<string, unknown>) {
  const name = String(p.leadName ?? 'el cliente')
  if (!ctx.scope.teamUser) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Abrir un chat nuevo exige tu usuario del equipo vinculado',
    )
  }
  if (!withinContactHours(ctx.now, { timeZone: ctx.timezone })) {
    throw new AppError(409, 'CONFLICT', OUT_OF_HOURS(name), { copilot: 'contact_hours' })
  }
  const input = newChatSchema.parse({
    phone: p.phone,
    text: p.text,
    ...(p.leadName ? { name: String(p.leadName).slice(0, 120) } : {}),
    // El contacto YA está en el CRM (su autorización se declaró al registrarlo); no se crea otro.
    dataAuthorization: true,
  })
  await startNewChat(ctx.deps, ctx.scope, input, ctx.now)
  return `✅ Le abrí un chat nuevo a ${name} y le envié el mensaje (queda tomado a tu nombre en la Bandeja)`
}
