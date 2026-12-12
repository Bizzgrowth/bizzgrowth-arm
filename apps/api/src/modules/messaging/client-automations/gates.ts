import type { ClientAutomationBlock } from '@inmobiliaria/contracts'
import { and, eq, or } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { type conversations, copilotMembers, type leads, users } from '../../../db/schema'
import type { MetaTemplateName } from '../../../integrations/whatsapp'
import { safeTimezone } from '../../appointments/rules'
import { contactHashKeys } from '../../data-rights/contact-hash'
import { inboxLimits } from '../../inbox/settings'
import { type ResolvedChannel, resolveChannel } from '../../whatsapp/channels'
import { inboundRouteOf, testModeHolds } from '../../whatsapp/numbers/inbound'
import { withinContactHours } from '../contact-hours'
import { hasNoContact, leadIdentities } from '../no-contact'
import { isExcluded } from '../pipeline/inbound-media'
import { contactOf, windowOpen } from '../pipeline/resume-gates'
import type { PipelineDeps } from '../pipeline/shared'
import { proactiveBlock } from '../proactive-guard'
import { botCtx, tenantInfo } from '../store'
import { metaTemplateStatus, type TemplateStatus } from './followup-template'

/*
 * COMPUERTAS comunes de las automatizaciones del Empleado IA hacia clientes
 * (RECORDATORIOS-MATRIZ.md §7). Todas deterministas: el código decide SI se puede escribir; QUÉ
 * se escribe lo decide la IA (seguimiento) o la configuración (encuesta, confirmación). En orden:
 *  1. Empleado IA apagado en la inmobiliaria · chat tomado por un asesor · IA en pausa en el chat.
 *  2. Contacto marcado como spam · contacto del equipo (usuario activo o persona del copiloto
 *     con ese celular/LID) · excluido, revocó, bloqueado o en la lista de spam (`isExcluded`, lo
 *     mismo que frena un mensaje entrante) · pidió no recibir mensajes (`opt_out`, por
 *     TODAS sus identidades: también número oculto e Instagram/Messenger, `no-contact.ts`).
 *  3. Franja legal (Ley 2300 en la hora de la inmobiliaria, festivos de Colombia): APLAZA.
 *  4. Vía conectada · ventana de 24 h (API oficial/Twilio: sin plantilla aprobada no se envía;
 *     Instagram/Messenger: solo dentro de 24 h) · modo prueba del número. si quien llama
 *     ofrece una plantilla (`template`) y la vía de Meta la tiene APROBADA, la ventana cerrada no
 *     frena: sale la plantilla (con las demás compuertas iguales); si no, `window_closed` con el
 *     estado de la plantilla (`templateStatus`) para la traza.
 *  5. Tope de mensajes sin que el cliente escriba (`proactiveBlock`, Configuración › Bandeja): APLAZA.
 */

type ConvRow = typeof conversations.$inferSelect
type LeadRow = typeof leads.$inferSelect

export interface GateInput {
  tenantId: string
  lead: LeadRow
  conv: ConvRow
  now: Date
  /** plantilla de Meta con la que se puede escribir fuera de 24 h (si está aprobada). */
  template?: MetaTemplateName
}

export type GateResult =
  | {
      ok: true
      channel: ResolvedChannel
      address: string
      /** la ventana está cerrada y debe salir ESTA plantilla (aprobada); null = texto libre. */
      template: MetaTemplateName | null
    }
  | { ok: false; block: ClientAutomationBlock; templateStatus?: TemplateStatus }

/** ¿El celular o el LID del contacto es de alguien del equipo de ESTA inmobiliaria? */
export async function isTeamContact(tx: Tx, tenantId: string, lead: LeadRow): Promise<boolean> {
  const memberConds = [
    ...(lead.phone ? [eq(copilotMembers.phone, lead.phone)] : []),
    ...(lead.whatsappLid ? [eq(copilotMembers.lid, lead.whatsappLid)] : []),
  ]
  if (memberConds.length) {
    const [m] = await tx
      .select({ id: copilotMembers.id })
      .from(copilotMembers)
      .where(and(eq(copilotMembers.tenantId, tenantId), or(...memberConds)))
      .limit(1)
    if (m) return true
  }
  if (!lead.phone) return false
  const [u] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.phone, lead.phone), eq(users.isActive, true)))
    .limit(1)
  return Boolean(u)
}

export async function clientAutomationGate(deps: PipelineDeps, g: GateInput): Promise<GateResult> {
  const { lead, conv, tenantId, now } = g
  const base = await deps.data.withTenant(botCtx(tenantId), async (tx) => ({
    info: await tenantInfo(tx, tenantId),
    team: await isTeamContact(tx, tenantId, lead),
    limits: await inboxLimits(tx, tenantId),
  }))
  const no = (block: ClientAutomationBlock): GateResult => ({ ok: false, block })
  if (!(base.info?.settings.bot_enabled ?? true)) return no('bot_disabled')
  if (conv.takenBy) return no('taken')
  if (conv.botPaused) return no('paused')
  if (lead.spamAt) return no('spam')
  if (base.team) return no('team')
  const { channelType, address } = contactOf(lead)
  if (!address) return no('no_channel')
  const identity =
    channelType === 'whatsapp'
      ? { phone: lead.phone, lid: lead.whatsappLid, bsuid: lead.whatsappBsuid }
      : undefined
  if (await isExcluded(deps, tenantId, address, channelType, identity)) return no('excluded')
  const optedOut = await deps.data.withSystem((tx) =>
    hasNoContact(tx, tenantId, leadIdentities(lead), contactHashKeys(deps.env)),
  )
  if (optedOut) return no('excluded')

  const hours = {
    timeZone: safeTimezone(base.info?.settings.timezone ?? 'America/Bogota'),
    country: base.info?.settings.country ?? 'CO',
  }
  if (!withinContactHours(now, hours)) return no('hours')

  const channel = await resolveChannel(deps, tenantId, {
    channelId: channelType === 'whatsapp' ? conv.lastInboundChannelId : lead.contactChannelId,
    channelType,
  })
  if (!channel) return no('no_channel')
  let template: MetaTemplateName | null = null
  if (!windowOpen(channel, conv, channelType, now)) {
    if (!g.template || channelType !== 'whatsapp' || channel.row.provider !== 'meta')
      return no('window_closed')
    const templateStatus = metaTemplateStatus(channel, g.template)
    if (templateStatus !== 'approved') return { ok: false, block: 'window_closed', templateStatus }
    template = g.template
  }
  if (channelType === 'whatsapp') {
    const route = await inboundRouteOf(deps, tenantId, channel.row.id)
    if (testModeHolds(route, address)) return no('test_mode')
  }
  const capped = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    proactiveBlock(tx, {
      tenantId,
      phone: channelType === 'whatsapp' ? address : null,
      route: null,
      reopenSentAt: conv.reopenSentAt,
      now,
      maxPer24h: base.limits.proactiveMaxPer24h,
    }),
  )
  if (capped === 'opt_out') return no('excluded')
  if (capped === 'limit') return no('daily_cap')
  return { ok: true, channel, address, template }
}
