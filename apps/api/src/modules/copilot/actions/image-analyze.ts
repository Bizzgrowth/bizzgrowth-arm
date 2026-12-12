import { UpstreamError } from '../../../integrations/http'
import { noteStep } from '../../../lib/step-trace'
import { resolveLlmChain } from '../../ai-providers/chain'
import { recordAiUsage } from '../../ai-usage/record'
import { fail, NO_ANALYZE, part } from './image-gen'
import { resolveSource } from './image-source'
import { loadImagesConfig } from './image-store'
import { type ActionCtx, type QueryDef, type QueryResult, str } from './types'

/*
 * ANALIZAR una imagen («¿qué ves en esta foto?», «¿sirve de portada?») y PROMPT SUGERIDO
 * («dame un prompt para mejorar esta foto»). Solo texto: usan la cadena de texto/visión CONFIGURADA
 * en la consola (en producción, DeepSeek primero), nunca Gemini fijo, y no cuestan una imagen.
 * Analizar exige el permiso propio «Analizar imágenes»; el prompt sugerido, ese o el de «Crear y
 * editar imágenes». La imagen sale del mismo hilo de edición que `edit_image` (image-source.ts).
 */

const OFF =
  'Las imágenes con IA están apagadas en esta inmobiliaria: un administrador las enciende en Configuración › Notificaciones › Copiloto del equipo › Imágenes con IA.'
const DOWN = 'No pude analizar la imagen: la IA no respondió. Inténtalo en unos minutos.'

async function runAnalysis(
  ctx: ActionCtx,
  params: Record<string, unknown>,
  task: 'analyze' | 'prompt',
): Promise<QueryResult> {
  const config = await loadImagesConfig(ctx.deps, ctx.scope.auth.tenant.id)
  if (!config.enabled) return fail(OFF, 'not_supported')
  const allowed =
    task === 'analyze' ? ctx.member.canAnalyze : ctx.member.canAnalyze || ctx.member.canImages
  if (!allowed) return fail(NO_ANALYZE, 'permission')
  const ai = ctx.deps.integrations.ai
  if (!ai.configured || !ai.images) return fail(DOWN, 'ai_unavailable')
  const found = await resolveSource(ctx, { ...params, source: params.source ?? 'preview' })
  if (!found.ok)
    return found.ask ? { ok: true, text: found.reply, log: found.reply } : fail(found.reply)
  const started = Date.now()
  let out: Awaited<ReturnType<typeof ai.images.analyze>>
  try {
    out = await ai.images.analyze({
      image: part(found.source.pic),
      question: str(params.question, 1000) || ctx.text || '',
      task,
      llm: await resolveLlmChain(ctx.deps),
    })
  } catch (err) {
    noteStep('copilot_image', 'error', {
      task,
      status: err instanceof UpstreamError ? err.status : 0,
    })
    return fail(DOWN, 'ai_unavailable')
  }
  await recordAiUsage(ctx.deps, {
    tenantId: ctx.scope.auth.tenant.id,
    source: 'copilot',
    leadId: null,
    conversationId: null,
    version: null,
    usage: out.usage ?? null,
    tools: [task === 'prompt' ? 'suggest_image_prompt' : 'analyze_image'],
    durationMs: Date.now() - started,
    outcome: 'ok',
    timezone: ctx.timezone,
    occurredAt: ctx.now,
  })
  const text = out.text.trim().slice(0, 1500)
  if (task === 'prompt') {
    const reply = `Prompt sugerido (cópialo y mándamelo citando la foto o la vista previa para aplicarlo):\n\n${text}`
    return { ok: true, text: reply, log: 'Le sugerí un prompt de edición para la imagen.' }
  }
  return { ok: true, text, log: 'Le describí la imagen que pidió.' }
}

export const analyzeImageQuery: QueryDef = {
  kind: 'analyze_image',
  level: 'query',
  description:
    'DESCRIBIR o REVISAR una imagen («¿qué ves?», «¿sirve de portada?», «¿qué le falta?»): una foto de un apartamento por su número, una imagen que mandaron al chat o una vista previa. Solo texto.',
  params: '{"question": "su pregunta", "property": "P1", "photo": 3, "preview": 2}',
  run: (ctx, params) => runAnalysis(ctx, params, 'analyze'),
}

export const suggestImagePromptQuery: QueryDef = {
  kind: 'suggest_image_prompt',
  level: 'query',
  description:
    '«Dame un prompt para mejorar esta foto»: devuelve un prompt de edición listo para copiar (solo texto, no genera la imagen). Si después lo pegan citando la foto o la vista previa, eso es edit_image con ese texto.',
  params: '{"question": "para qué la quiere", "property": "P1", "photo": 3, "preview": 2}',
  run: (ctx, params) => runAnalysis(ctx, params, 'prompt'),
}
