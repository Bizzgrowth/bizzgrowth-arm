import { type LeadStatus, normalizePhone, ok } from '@inmobiliaria/contracts'
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm'
import { appointments, conversations, leadSignals, leads, messages } from '../../../db/schema'
import { samePhone } from '../../../integrations/whatsapp/phone'
import { auditSystem } from '../../../lib/audit'
import { emitDomainEvent } from '../../../lib/domain-events'
import { errors } from '../../../lib/errors'
import { publishEvent } from '../../../realtime/hub'
import { contactHashKeys } from '../../data-rights/contact-hash'
import { systemActor } from '../../leads/merge-actor'
import { suggestClose } from '../../leads/review'
import { isClosingStatus } from '../../leads/review-sql'
import { linkHiddenWhatsappNumber, whatsappAliasLead } from '../../leads/whatsapp-identity'
import { markNoContact } from '../../messaging/no-contact'
import { isAvailableStatus, propertyStatuses } from '../../messaging/property-availability'
import { tenantInfo } from '../../messaging/store'
import { assertTenant, assertTurnLead } from '../auth'
import * as s from '../schemas'
import { type BotRouteContext, type BotRouter, jsonBody, parse } from './shared'

// Leads: contexto del lead (B.2) y actualización (B.3).

export function registerLeadRoutes(r: BotRouter, { deps, run, now }: BotRouteContext) {
  // B.2
  r.get('/get-lead-context', async (c) => {
    const q = parse(s.leadContextQuerySchema, c.req.query())
    assertTenant(c.var.bot, q.tenant_id)
    const turn = assertTurnLead(c.var.bot, { phone: q.phone })
    const data = await run(q.tenant_id, async (tx) => {
      const info = await tenantInfo(tx, q.tenant_id)
      const [lead] = await tx
        .select()
        .from(leads)
        .where(
          // SEC-27: solo el lead del turno (`assertTurnLead` ya exige que `phone` sea el del
          // turno). sin filtrar por `leads.phone`: un cliente con el número oculto no lo
          // tiene (su clave es el LID/BSUID) y aun así es el lead del turno.
          and(eq(leads.tenantId, q.tenant_id), eq(leads.id, turn.leadId)),
        )
      let conversation = null
      let appts: unknown[] = []
      if (lead) {
        const [conv] = await tx
          .select()
          .from(conversations)
          .where(eq(conversations.leadId, lead.id))
          .orderBy(desc(conversations.createdAt))
          .limit(1)
        if (conv) {
          const msgs = await tx
            .select({
              role: messages.role,
              content: messages.content,
              created_at: messages.createdAt,
            })
            .from(messages)
            .where(eq(messages.conversationId, conv.id))
            .orderBy(desc(messages.createdAt))
            .limit(20)
          conversation = {
            id: conv.id,
            status: conv.status,
            bot_paused: conv.botPaused,
            messages: msgs.reverse(),
          }
        }
        const rows = await tx
          .select({
            id: appointments.id,
            scheduled_at: appointments.scheduledAt,
            status: appointments.status,
            property_id: appointments.propertyId,
          })
          .from(appointments)
          .where(
            and(
              eq(appointments.leadId, lead.id),
              inArray(appointments.status, ['scheduled', 'confirmed', 'pending_approval']),
            ),
          )
          .orderBy(asc(appointments.scheduledAt))
        const statuses = await propertyStatuses(
          tx,
          q.tenant_id,
          rows.map((a) => a.property_id),
        )
        appts = rows.map((a) => ({
          ...a,
          property_available: a.property_id ? isAvailableStatus(statuses.get(a.property_id)) : null,
        }))
      }
      return {
        lead: lead
          ? {
              id: lead.id,
              name: lead.name,
              phone: lead.phone,
              status: lead.status,
              score: lead.score,
              preferences: lead.preferences,
              conversation_summary: lead.conversationSummary,
              properties_viewed: lead.propertiesViewed,
            }
          : null,
        conversation,
        appointments: appts,
        bot_prompt: info?.botPrompt ?? null,
        bot_enabled: info?.settings.bot_enabled ?? true,
        rag_context: null,
      }
    })
    return c.json(ok(data))
  })

  // B.3
  r.post('/update-lead', async (c) => {
    const body = parse(s.updateLeadSchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    // SEC-27: el lead es SIEMPRE el del turno (la API lo crea antes de llamar al agente); ya no
    // se hace upsert por teléfono desde aquí, así que un turno de prueba (lead ficticio del
    // monitor) no puede crear leads.
    const turn = assertTurnLead(c.var.bot, { phone: body.phone, leadId: body.lead_id })
    const leadId = body.lead_id ?? turn.leadId
    const out = await run(body.tenant_id, async (tx) => {
      const [found] = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.tenantId, body.tenant_id), eq(leads.id, leadId)))
      if (!found) throw errors.notFound('Lead')
      let current = found
      const isNew = false
      const patch: Partial<typeof leads.$inferInsert> = { lastContactAt: now() }
      const extraNotes: string[] = []
      // Teléfono que el cliente dio para que lo llamen (Instagram/Messenger no traen teléfono).
      const contactPhone = body.contact_phone ? normalizePhone(body.contact_phone) : null
      // cliente de WhatsApp con el número oculto → ese es SU número: se guarda y, si ya era
      // de otro lead (p. ej. uno del portal), ese otro se une a ESTE (el lead del turno).
      if (contactPhone && current.channel === 'whatsapp' && !current.phone) {
        // SEGURIDAD: un número dicho en el chat NO está verificado. Si ya es de OTRO cliente, unir
        // los leads le mostraría a quien escribe la memoria, las preferencias y las citas del otro
        // (suplantación). Solo se guarda si nadie lo tiene; si no, lo decide una persona.
        const owner = await phoneOwnerLead(tx, body.tenant_id, contactPhone, current.id)
        if (owner) {
          extraNotes.push(
            `El cliente dice que su número es ${contactPhone}, pero ya es de otro lead (${owner.name ?? 'sin nombre'}, ${owner.id}). No se unieron automáticamente: verifícalo y únelos desde el panel si es la misma persona.`,
          )
        } else {
          const linked = await linkHiddenWhatsappNumber(
            tx,
            systemActor(body.tenant_id, 'Empleado IA (número dado en el chat)'),
            current.id,
            contactPhone,
          )
          if (linked) current = linked.lead
        }
      } else if (contactPhone && current.channel === 'whatsapp') {
        if (!samePhone(contactPhone, current.phone)) {
          extraNotes.push(`Otro teléfono de contacto: ${contactPhone}`)
        }
      } else if (contactPhone && !samePhone(contactPhone, current.phone)) {
        patch.phone = contactPhone
        if (current.phone) extraNotes.push(`Teléfono anterior: ${current.phone}`)
        // Posible mismo cliente por WhatsApp: NO se fusiona solo; el equipo decide.
        const [twin] = await tx
          .select({ id: leads.id, name: leads.name })
          .from(leads)
          .where(
            and(
              eq(leads.tenantId, body.tenant_id),
              eq(leads.channel, 'whatsapp'),
              eq(leads.phone, contactPhone),
            ),
          )
        if (twin) {
          extraNotes.push(
            `Posible mismo cliente que el lead de WhatsApp ${twin.name ?? contactPhone} (${twin.id}); no se fusionan automáticamente.`,
          )
        }
      }
      // el nombre que el cliente le dio al asistente (el del perfil nunca llega aquí).
      if (body.name) {
        patch.name = body.name
        patch.nameSource = 'client'
      }
      if (body.email) patch.email = body.email
      if (body.score !== undefined) patch.score = body.score
      // (SEC-28): el asistente nunca cierra (won/lost) ni reabre un lead que una persona ya
      // cerró; los demás cambios de estado se mantienen como antes.
      if (body.status && !isClosingStatus(body.status) && !isClosingStatus(current.status)) {
        patch.status = body.status
      }
      const closing =
        body.close_suggestion ??
        (isClosingStatus(body.status) ? { status: body.status, reason: undefined } : null)
      if (body.tags) patch.tags = body.tags
      if (body.conversation_summary) patch.conversationSummary = body.conversation_summary
      if (body.properties_viewed) patch.propertiesViewed = body.properties_viewed
      if (body.preferences) {
        patch.preferences = {
          ...((current.preferences ?? {}) as Record<string, unknown>),
          ...body.preferences,
        }
      }
      // el cliente pidió no recibir más mensajes por iniciativa nuestra (Ley 2300; la IA
      // decide la intención en cualquier idioma): nada proactivo le vuelve a salir (`no-contact.ts`).
      const noContact =
        body.no_contact === true &&
        (await markNoContact(
          tx,
          {
            tenantId: body.tenant_id,
            lead: current,
            name: current.name,
            keys: contactHashKeys(deps.env),
          },
          `Pidió por el chat no recibir más mensajes de la inmobiliaria (${now().toISOString().slice(0, 10)})`,
        ))
      if (noContact) {
        extraNotes.push(
          'Pidió no recibir más mensajes por iniciativa de la inmobiliaria (Ley 2300): no le salen recordatorios, avisos, seguimientos ni encuestas. Si vuelve a escribir, se le responde.',
        )
        await auditSystem(tx, {
          tenantId: body.tenant_id,
          action: 'lead.no_contact',
          entity: 'lead',
          entityId: current.id,
          diff: { source: 'opt_out', by: 'assistant' },
        })
      }
      // SEC-28: lo que escribe el modelo queda marcado como del asistente (no como del equipo).
      const newNotes = [body.notes ? `Empleado IA: ${body.notes}` : null, ...extraNotes].filter(
        Boolean,
      )
      if (newNotes.length) {
        const stamp = now().toISOString().slice(0, 10)
        patch.notes = [current.notes, ...newNotes.map((n) => `[${stamp}] ${n}`)]
          .filter(Boolean)
          .join('\n')
      }
      const [lead] = await tx.update(leads).set(patch).where(eq(leads.id, current.id)).returning()
      const l = lead ?? current
      // señal de interés marcada por la IA (una fila por señal y vez; la alerta las cuenta).
      const signals = [...new Set(body.signals ?? [])]
      if (signals.length) {
        await tx
          .insert(leadSignals)
          .values(signals.map((signal) => ({ tenantId: body.tenant_id, leadId: l.id, signal })))
      }
      const suggestion = closing
        ? await suggestClose(tx, {
            tenantId: body.tenant_id,
            lead: current,
            suggestedStatus: closing.status,
            reason: closing.reason ?? body.notes ?? null,
          })
        : null
      if (suggestion && closing) {
        await auditSystem(tx, {
          tenantId: body.tenant_id,
          action: 'lead.close_suggested',
          entity: 'lead',
          entityId: l.id,
          diff: { suggestedStatus: closing.status, suggestionId: suggestion.id },
        })
      }
      const statusChanged = l.status !== current.status
      if (statusChanged || suggestion) {
        await publishEvent(tx, body.tenant_id, 'lead.updated', {
          id: l.id,
          status: l.status as LeadStatus,
        })
      }
      if (statusChanged) {
        // Webhooks salientes.
        await emitDomainEvent(tx, body.tenant_id, 'lead.status_changed', {
          leadId: l.id,
          from: current.status as LeadStatus,
          to: l.status as LeadStatus,
        })
      }
      return {
        lead_id: l.id,
        is_new: isNew,
        lead: {
          id: l.id,
          phone: l.phone,
          name: l.name,
          status: l.status,
          score: l.score,
          preferences: l.preferences,
        },
        // el cierre queda para revisión del equipo (el asistente no lo anuncia como hecho).
        ...(suggestion ? { close_suggestion: 'pending_review' as const } : {}),
        ...(noContact ? { no_contact: true as const } : {}),
      }
    })
    return c.json(ok(out))
  })
}

/** Otro lead (propio o por alias de una fusión) que ya tiene ese teléfono, o null. */
async function phoneOwnerLead(
  tx: Parameters<typeof whatsappAliasLead>[0],
  tenantId: string,
  phone: string,
  selfId: string,
): Promise<{ id: string; name: string | null } | null> {
  const [own] = await tx
    .select({ id: leads.id, name: leads.name })
    .from(leads)
    .where(and(eq(leads.tenantId, tenantId), eq(leads.phone, phone), ne(leads.id, selfId)))
    .limit(1)
  if (own) return own
  const alias = await whatsappAliasLead(tx, tenantId, { phone, lid: null, bsuid: null })
  return alias && alias.id !== selfId ? { id: alias.id, name: alias.name } : null
}
