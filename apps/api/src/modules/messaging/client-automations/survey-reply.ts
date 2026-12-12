import type { MessageChoice } from '@inmobiliaria/contracts'
import { and, desc, eq, gt, inArray, isNull, or } from 'drizzle-orm'
import { visitSurveys } from '../../../db/schema'
import { errorMessage } from '../../../integrations/http'
import { resolveLlmChain } from '../../ai-providers/chain'
import type { PipelineDeps } from '../pipeline/shared'
import { botCtx, logStep } from '../store'

/*
 * Respuesta del cliente a la ENCUESTA después de la visita. Corre en el mensaje entrante
 * ANTES del turno de la IA y no lo reemplaza (el Empleado IA agradece con naturalidad: ve la
 * encuesta y la respuesta en el historial):
 *  1. Eligió una opción del menú 1–5 (botón/fila de Meta, o número/emoji/texto por QR con el parseo
 *     de menús de `menus/resolve.ts`) → se registra sin IA.
 *  2. Cualquier otro texto mientras la encuesta espera respuesta (`SURVEY_ANSWER_HOURS`) o, ya
 *     calificada, su comentario (`COMMENT_HOURS`) → la IA barata lo interpreta en cualquier idioma
 *     («5 estrellas, muy amable», «great visit!», «👍👍», «regular, llegó tarde») y dice si es una
 *     respuesta a la encuesta; si no lo es, no se toca nada (sigue la conversación normal).
 * Una calificación por encuesta (la primera vale); el comentario se guarda una vez.
 */

export const SURVEY_ANSWER_HOURS = 48
const COMMENT_HOURS = 2
const HOUR = 3_600_000
const OPTION = /^menu:survey:([0-9a-f-]{36}):([1-5])$/i
const QUESTION = '¿Cómo calificarías la visita de 1 a 5? Si quieres, cuéntanos qué te pareció.'

export interface SurveyReplyInput {
  tenantId: string
  leadId: string
  phone: string
  text: string
  choice: MessageChoice | null
  now: Date
}

type Survey = typeof visitSurveys.$inferSelect

async function openSurvey(deps: PipelineDeps, i: SurveyReplyInput): Promise<Survey | null> {
  const [row] = await deps.data.withTenant(botCtx(i.tenantId), (tx) =>
    tx
      .select()
      .from(visitSurveys)
      .where(
        and(
          eq(visitSurveys.leadId, i.leadId),
          inArray(visitSurveys.status, ['sent', 'answered']),
          or(
            and(
              eq(visitSurveys.status, 'sent'),
              gt(visitSurveys.sentAt, new Date(i.now.getTime() - SURVEY_ANSWER_HOURS * HOUR)),
            ),
            and(
              eq(visitSurveys.status, 'answered'),
              isNull(visitSurveys.comment),
              gt(visitSurveys.answeredAt, new Date(i.now.getTime() - COMMENT_HOURS * HOUR)),
            ),
          ),
        ),
      )
      .orderBy(desc(visitSurveys.sentAt))
      .limit(1),
  )
  return row ?? null
}

async function save(
  deps: PipelineDeps,
  i: SurveyReplyInput,
  survey: Survey,
  rating: number | null,
  comment: string | null,
  via: 'menu' | 'ai',
): Promise<boolean> {
  const set: Partial<Survey> = {}
  if (rating && survey.status === 'sent') {
    set.rating = rating
    set.status = 'answered'
    set.answeredAt = i.now
  }
  const clean = comment?.trim().slice(0, 1000) || null
  if (clean && !survey.comment) set.comment = clean
  if (Object.keys(set).length === 0) return false
  await deps.data.withTenant(botCtx(i.tenantId), (tx) =>
    tx
      .update(visitSurveys)
      .set(set)
      .where(and(eq(visitSurveys.id, survey.id), eq(visitSurveys.leadId, i.leadId))),
  )
  await logStep(deps, {
    tenantId: i.tenantId,
    phone: i.phone,
    leadId: i.leadId,
    step: 'lead_context',
    status: 'ok',
    details: { reason: 'survey_reply', surveyId: survey.id, rating: set.rating ?? null, via },
  })
  return true
}

/** `true` si registró algo. Nunca lanza (si falla, la conversación sigue normal). */
export async function handleSurveyReply(deps: PipelineDeps, i: SurveyReplyInput): Promise<boolean> {
  try {
    const picked = OPTION.exec(i.choice?.optionId ?? '')
    const survey = await openSurvey(deps, i)
    if (!survey) return false
    if (picked) {
      // Un botón de una encuesta que no es la abierta de ESTE cliente se ignora.
      if (picked[1]?.toLowerCase() !== survey.id) return false
      return save(deps, i, survey, Number(picked[2]), null, 'menu')
    }
    const text = i.text.trim()
    const ai = deps.integrations.ai.automations
    if (!text || !ai) return false
    const out = await ai.surveyReply({
      llm: await resolveLlmChain(deps),
      stage: survey.status === 'sent' ? 'rating' : 'comment',
      question: QUESTION,
      reply: text.slice(0, 1000),
    })
    if (!out.is_answer) return false
    const rating = out.rating && out.rating >= 1 && out.rating <= 5 ? Math.round(out.rating) : null
    return save(deps, i, survey, rating, out.comment, 'ai')
  } catch (err) {
    deps.logger.warn(
      { err: errorMessage(err), tenantId: i.tenantId },
      'no se pudo registrar la respuesta a la encuesta',
    )
    return false
  }
}
