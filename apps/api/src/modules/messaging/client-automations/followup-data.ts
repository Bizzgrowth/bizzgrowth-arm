import { leadPreferencesSchema } from '@inmobiliaria/contracts'
import { and, desc, eq, gt, inArray, isNull, type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { leadMemory, messages, properties } from '../../../db/schema'
import type { AiFollowupRequest } from '../../../integrations/ai/automations'

/*
 * Datos del SEGUIMIENTO ÚNICO de clientes fríos (RECORDATORIOS-MATRIZ.md §7.1).
 * Candidata = conversación de un cliente (no grupo, sin borrar) donde:
 *  - lo último que se dijo (cliente, equipo o Empleado IA) es NUESTRO y tiene entre `days` y
 *    `days + 7` días (el cliente dejó de responder; lo más viejo ya no se retoma);
 *  - el cliente escribió al menos 2 mensajes (un «hola» suelto no es conversación); si hubo
 *    intención real lo decide la IA al redactar (`send: false` = no se envía);
 *  - todavía no recibió seguimiento DESDE su último mensaje (`context.cold_followup`): uno por
 *    conversación fría; si responde, vuelve el flujo normal y otra pausa larga permite otro;
 *  - el lead no está cerrado (`won`/`lost`) ni tiene una visita activa por delante.
 */

/** Marca en `conversations.context` (jsonb): seguimiento hecho después de ESE mensaje del cliente. */
export const COLD_KEY = 'cold_followup'
const LOOKBACK_DAYS = 7
const MIN_USER_MESSAGES = 2
const MAX_PER_RUN = 20
const HISTORY = 20
const DAY = 86_400_000

export interface ColdCandidate {
  conversationId: string
  leadId: string
  lastUserMessageId: string
  lastAt: Date
}

export async function coldCandidates(
  tx: Tx,
  tenantId: string,
  days: number,
  now: Date,
): Promise<ColdCandidate[]> {
  const until = new Date(now.getTime() - days * DAY).toISOString()
  const since = new Date(now.getTime() - (days + LOOKBACK_DAYS) * DAY).toISOString()
  const rows = await tx.execute<{
    conversation_id: string
    lead_id: string
    last_user_id: string
    last_at: Date | string
  }>(sql`
    select c.id as conversation_id, c.lead_id, lu.id as last_user_id, la.created_at as last_at
    from public.conversations c
    join public.leads l on l.id = c.lead_id
    join lateral (
      select m.role, m.created_at from public.messages m
      where m.conversation_id = c.id and m.role in ('user', 'assistant') and m.deleted_at is null
      order by m.created_at desc, m.id desc limit 1) la on true
    join lateral (
      select m.id from public.messages m
      where m.conversation_id = c.id and m.role = 'user' and m.deleted_at is null
      order by m.created_at desc, m.id desc limit 1) lu on true
    where c.tenant_id = ${tenantId}::uuid and c.lead_id is not null and c.deleted_at is null
      and l.status not in ('won', 'lost')
      and la.role = 'assistant'
      and la.created_at < ${until}::timestamptz and la.created_at > ${since}::timestamptz
      and (select count(*) from public.messages m where m.conversation_id = c.id
             and m.role = 'user' and m.deleted_at is null) >= ${MIN_USER_MESSAGES}::int
      and coalesce(c.context -> ${COLD_KEY}::text ->> 'after_user_message_id', '') <> lu.id::text
      and not exists (select 1 from public.appointments a where a.lead_id = c.lead_id
             and a.status in ('scheduled', 'confirmed', 'pending_approval')
             and a.scheduled_at > ${now.toISOString()}::timestamptz)
    order by la.created_at asc
    limit ${MAX_PER_RUN}`)
  return [...rows].map((r) => ({
    conversationId: r.conversation_id,
    leadId: r.lead_id,
    lastUserMessageId: r.last_user_id,
    lastAt: new Date(r.last_at),
  }))
}

/**
 * Reclama la conversación (UPDATE condicional): dos workers no la siguen dos veces. Devuelve
 * false si otro ya la reclamó o el cliente escribió entretanto.
 */
export async function claimCold(
  tx: Tx,
  conversationId: string,
  lastUserMessageId: string,
  now: Date,
  status: string,
  reason: string | null = null,
): Promise<boolean> {
  const mark = { after_user_message_id: lastUserMessageId, at: now.toISOString(), status, reason }
  const rows = await tx.execute<{ id: string }>(sql`
    update public.conversations c
    set context = coalesce(c.context, '{}'::jsonb) || jsonb_build_object(${COLD_KEY}::text, ${JSON.stringify(mark)}::jsonb)
    where c.id = ${conversationId}::uuid
      and coalesce(c.context -> ${COLD_KEY}::text ->> 'after_user_message_id', '') <> ${lastUserMessageId}
      and (select m.id from public.messages m where m.conversation_id = c.id and m.role = 'user'
             and m.deleted_at is null order by m.created_at desc, m.id desc limit 1) = ${lastUserMessageId}::uuid
    returning c.id`)
  return rows.length > 0
}

/** Actualiza el estado de la marca ya reclamada (enviado, sin intención, falló). */
export async function setColdStatus(
  tx: Tx,
  conversationId: string,
  status: string,
  reason: string | null,
): Promise<void> {
  await tx.execute(sql`
    update public.conversations c
    set context = jsonb_set(c.context, ${`{${COLD_KEY}}`}::text[],
      (c.context -> ${COLD_KEY}::text) || ${JSON.stringify({ status, reason })}::jsonb)
    where c.id = ${conversationId}::uuid and c.context ? ${COLD_KEY}::text`)
}

type Built = Omit<AiFollowupRequest, 'llm' | 'tenant' | 'style' | 'now' | 'silent_days'>

/** Historial reciente, memoria e inmuebles nuevos que pueden encajar con lo que pidió. */
export async function followupContext(
  tx: Tx,
  a: {
    tenantId: string
    leadId: string
    conversationId: string
    name: string | null
    preferences: unknown
    since: Date
  },
): Promise<Built> {
  const recent = await tx
    .select({ role: messages.role, content: messages.content, createdAt: messages.createdAt })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, a.conversationId),
        inArray(messages.role, ['user', 'assistant']),
        isNull(messages.deletedAt),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(HISTORY)
  const [memory] = await tx
    .select({ summary: leadMemory.summary })
    .from(leadMemory)
    .where(eq(leadMemory.leadId, a.leadId))
  const prefs = leadPreferencesSchema.safeParse(a.preferences)
  const p = prefs.success ? prefs.data : {}
  const filters: SQL[] = [
    eq(properties.tenantId, a.tenantId),
    eq(properties.status, 'active'),
    eq(properties.moderationStatus, 'approved'),
    gt(properties.createdAt, a.since),
  ]
  if (p.operation_type) filters.push(eq(properties.operationType, p.operation_type))
  if (p.property_type?.length) filters.push(inArray(properties.propertyType, p.property_type))
  const fresh = await tx
    .select({
      id: properties.id,
      title: properties.title,
      operation: properties.operationType,
      propertyType: properties.propertyType,
      city: properties.city,
      zone: properties.zone,
      price: properties.price,
      currency: properties.currency,
      bedrooms: properties.bedrooms,
    })
    .from(properties)
    .where(and(...filters))
    .orderBy(desc(properties.createdAt))
    .limit(8)
  return {
    lead: { name: a.name, preferences: p as Record<string, unknown> },
    memory_summary: memory?.summary ?? null,
    messages: recent.reverse().map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.content.slice(0, 1500),
      created_at: m.createdAt.toISOString(),
    })),
    new_properties: fresh.map((f) => ({
      id: f.id,
      title: f.title,
      operation: f.operation,
      property_type: f.propertyType,
      city: f.city,
      zone: f.zone,
      price: f.price === null ? null : Number(f.price),
      currency: f.currency,
      bedrooms: f.bedrooms,
    })),
  }
}
