import type { AgentRunResult } from '../../../integrations/ai/client'
import { holdsConversation } from '../../escalations/hold'
import { createEscalationDedup } from '../escalations'
import { botCtx, logStep } from '../store'
import type { PipelineDeps } from './shared'
import type { Turn } from './turn'

/*
 * (campaña P5) — Red de seguridad: la respuesta le dice al cliente que ya lo pasó a una
 * persona («ya escalé tu caso», «ya le avisé al asesor», «un asesor te contactará») pero el turno
 * NO creó la escalación: nadie del equipo se enteraba y el cliente esperaba una llamada que no
 * llegaba. El servicio de IA ya reintenta forzando `crear_escalacion` (`answer_checks.py`); esto
 * es la última red.
 *
 * Decisión (lo más seguro): CREAR la escalación en vez de corregir el texto. Corregirlo exigiría
 * otro turno de la IA (más demora) o un texto armado que puede sonar raro; crearla hace verdad la
 * promesa y deja al equipo avisado, que es lo que el cliente espera. Para no frenar de más:
 *  - motivo según lo que escribió el cliente: pide una persona → `user_request`; reclamo →
 *    `complaint` (ambos traspasan y pausan según el nodo Escalación); si no, `complex_question`
 *    (informativa: el equipo recibe el aviso y el Empleado IA sigue atendiendo);
 *  - solo con afirmaciones (no con ofertas: «si quieres, un asesor te acompaña» no dispara) y
 *    nunca tras una herramienta de citas (ya avisan al asesor: «el asesor te confirma la cita»).
 */

const CLAIM_RE = new RegExp(
  [
    String.raw`\bya\s+(escal[eé]|le\s+(avis[eé]|aviso|pas[eé]|paso|ped[ií]|pido|coment[eé]|comento|inform[eé]|informo|notifiqu[eé]|notifico|envi[eé]|escrib[ií]|pregunt[eé]|consult[eé]))`,
    String.raw`\bestoy\s+escalando|\bhe\s+escalado|\bescal[eé]\s+(tu|su|el)\b|\bqued[oó]\s+escalad`,
    String.raw`\bdejad[oa]\s+(registrad|anotad)[oa]\s+(tu|su)\s+(solicitud|caso|consulta)`,
    String.raw`\b(le|les)\s+(acabo\s+de\s+)?(aviso|avis[eé]|paso|pas[eé]|comento|coment[eé]|notifico|notifiqu[eé])\s+(tu|su|el|al|a\s+(un|una|la|el|nuestr))`,
    String.raw`\b(un[ao]?|el|la|nuestr[oa])\s+(de\s+nuestr[oa]s\s+)?(asesor[a]?(es)?|compañer[oa]s?|agente|equipo|persona)\b[^.?!\n]{0,50}\b(se\s+comunicar[aá]|se\s+pondr[aá]\s+en\s+contacto|te\s+(contactar[aá]|escribir[aá]|llamar[aá]|atender[aá]))`,
  ].join('|'),
  'i',
)
const OFFER_RE =
  /[¿?]|\bsi\s+(quieres|deseas|gustas|prefieres|lo\s+necesitas|te\s+parece)\b|\bpuedo\b|\bpodemos\b|\bte\s+gustar[ií]a\b|\bquieres\s+que\b/i
const HUMAN_RE =
  /\b(hablar|comunicarme|chatear|atender(me)?)\s+con\s+(una?\s+|el\s+|la\s+|alg[uú]n\s+)?(persona|humano|asesor[a]?|agente|alguien|encargad[oa]|gerente)|\bpersona\s+real\b|\bun\s+humano\b|\bno\s+(con\s+)?(un\s+)?(bot|robot|m[aá]quina)\b/i
const COMPLAINT_RE =
  /p[eé]sim[oa]|mal[ií]sim[oa]|\bqueja\b|\breclamo\b|mal\s+servicio|\bestafa|nadie\s+me\s+(responde|contesta|llama|escribe)|llevo\s+\d+\s+d[ií]as\s+esperando|\bincumpl/i

const ESCALATION_ACTIONS = new Set([
  'escalation_created',
  'escalation_updated',
  'reschedule_escalated',
])
// Las herramientas de citas ya avisan al asesor (solicitud, cambio, «no asisto»): tras ellas, «ya
// le avisé al asesor» o «el asesor te confirma la visita» es cierto, no una escalación faltante.
const BOOKING_ACTIONS = new Set([
  'appointment_created',
  'appointment_rescheduled',
  'appointment_cancelled',
  'attendance_confirmed',
  'attendance_declined',
])

const sentences = (text: string) =>
  text
    .split(/(?<=[.!?\n])\s+/)
    .map((s) => s.trim())
    .filter(Boolean)

/** ¿El texto AFIRMA que el caso ya pasó (o está pasando) a una persona? */
export function promisesHandoff(text: string, actions: readonly string[] = []): boolean {
  if (actions.some((a) => BOOKING_ACTIONS.has(a))) return false
  return sentences(text).some((s) => CLAIM_RE.test(s) && !OFFER_RE.test(s))
}

export type PromisedReason = 'user_request' | 'complaint' | 'complex_question'

/** Motivo de la escalación según lo que pidió el cliente. */
export function promisedReason(clientText: string): PromisedReason {
  if (COMPLAINT_RE.test(clientText)) return 'complaint'
  if (HUMAN_RE.test(clientText)) return 'user_request'
  return 'complex_question'
}

/** ¿Hay que crear la escalación que la respuesta prometió? (puro: lo usan las pruebas) */
export function needsPromisedEscalation(result: AgentRunResult | null | undefined): boolean {
  if (!result || result.fallback || result.escalated) return false
  const actions = result.actions_performed ?? []
  if (actions.some((a) => ESCALATION_ACTIONS.has(a))) return false
  return promisesHandoff(result.reply_text ?? '', actions)
}

export const PROMISED_DETAIL =
  'El Empleado IA le dijo al cliente que lo pasaba con una persona, pero no había creado la escalación (red de seguridad).'

/** Crea la escalación prometida (deduplicada) y lo deja en el monitor. true = la creó o sumó. */
export async function ensurePromisedEscalation(
  deps: PipelineDeps,
  turn: Turn,
  a: { result: AgentRunResult; inboundText: string },
): Promise<boolean> {
  if (!needsPromisedEscalation(a.result)) return false
  const { job, lead, conv, now } = turn
  const reason = promisedReason(a.inboundText)
  const out = await deps.data.withTenant(botCtx(job.tenantId), async (tx) =>
    createEscalationDedup(
      tx,
      job.tenantId,
      {
        leadId: lead.id,
        conversationId: conv.id,
        reason,
        reasonDetail: PROMISED_DETAIL,
        priority: reason === 'complex_question' ? 'normal' : 'high',
        origin: 'automatic',
        reporterName: lead.name,
        hold: await holdsConversation(tx, job.tenantId, reason),
      },
      now,
    ),
  )
  await logStep(deps, {
    tenantId: job.tenantId,
    phone: job.phone,
    leadId: lead.id,
    step: 'escalation_safety_net',
    status: 'blocked',
    details: { reason, created: out.created, ticket: out.escalation.ticketNumber },
  })
  return true
}
