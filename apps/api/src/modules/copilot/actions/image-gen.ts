import { randomUUID } from 'node:crypto'
import type { CopilotImagesConfig } from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import { aiModelPrices, copilotMessages } from '../../../db/schema'
import type { AiImagePart } from '../../../integrations/ai/images'
import { UpstreamError } from '../../../integrations/http'
import { noteStep } from '../../../lib/step-trace'
import { resolveImageModels } from '../../ai-providers/image-models'
import { recordAiUsage } from '../../ai-usage/record'
import type { CopilotErrorCode } from '../errors'
import { type FormatPlan, formatLabel } from './image-formats'
import type { ImageCategory } from './image-policy'
import {
  type ImageRow,
  imagesUsed,
  insertVersion,
  loadImagesConfig,
  nextNumber,
  previewKey,
} from './image-store'
import type { ActionCtx, QueryResult } from './types'

/*
 * GENERAR y ENVIAR vistas previas (COPILOTO.md §10). Antes de llamar al modelo, en este
 * orden y sin costo: interruptor de la inmobiliaria, permiso PROPIO de la persona, modelo de imagen
 * configurado en la consola (nunca se supone), política de contenido (quien llama) y tope diario
 * (persona e inmobiliaria; cada formato cuenta). Cada resultado se guarda como VERSIÓN (solo
 * agregar), se envía al chat como «Vista previa N · formato · tamaño · basada en la M · origen» y su
 * consumo va al control de gasto de la IA (`ai_usage_*`, fuente `copilot`).
 */

export type Need = 'images' | 'analyze'

const OFF =
  'Las imágenes con IA están apagadas en esta inmobiliaria: un administrador las enciende en Configuración › Notificaciones › Copiloto del equipo › Imágenes con IA.'
export const NO_IMAGES =
  'No tienes permiso para crear o editar imágenes; pídeselo a un administrador.'
export const NO_ANALYZE = 'No tienes permiso para analizar imágenes; pídeselo a un administrador.'
const NO_MODEL =
  'Falta configurar el «Modelo para imágenes» en la Consola de plataforma › IA: todavía no puedo crear ni editar imágenes. No gasté nada.'
const AI_DOWN =
  'No pude generar la imagen: el modelo de imágenes no respondió. Inténtalo en unos minutos (no se descontó de tu cupo).'
const BLOCKED =
  'Los filtros de seguridad de Google no permitieron esa imagen y no la guardé. Pídemela de otra forma.'

export const fail = (reply: string, code: CopilotErrorCode = 'validation'): QueryResult => ({
  ok: false,
  reply,
  code,
})

/** Interruptor + permiso propio (+ modelo de imagen). null = puede seguir. */
export async function imageGate(
  ctx: ActionCtx,
  need: Need,
): Promise<{ refuse: QueryResult } | { config: CopilotImagesConfig }> {
  const config = await loadImagesConfig(ctx.deps, ctx.scope.auth.tenant.id)
  if (!config.enabled) return { refuse: fail(OFF, 'not_supported') }
  const allowed = need === 'images' ? ctx.member.canImages : ctx.member.canAnalyze
  if (!allowed) return { refuse: fail(need === 'images' ? NO_IMAGES : NO_ANALYZE, 'permission') }
  if (!ctx.deps.integrations.ai.configured || !ctx.deps.integrations.ai.images) {
    return { refuse: fail(AI_DOWN, 'ai_unavailable') }
  }
  return { config }
}

const b64 = (data: Uint8Array) => Buffer.from(data).toString('base64')
const MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif'])
export const part = (p: { data: Uint8Array; mime: string }): AiImagePart => ({
  data_base64: b64(p.data),
  mime_type: (MIMES.has(p.mime) ? p.mime : 'image/jpeg') as AiImagePart['mime_type'],
})

export interface GenSpec {
  mode: 'edit' | 'create'
  /** Lo que se le pide al modelo (el pedido de la persona). */
  instruction: string
  base: { data: Uint8Array; mime: string } | null
  refs: { data: Uint8Array; mime: string }[]
  plan: FormatPlan
  category: ImageCategory
  context: string | null
  sourceKind: 'listing' | 'chat' | 'preview' | 'none'
  propertyId: string | null
  sourcePosition: number | null
  sourceUrl: string | null
  sourceRef: string | null
  parent: ImageRow | null
  /** «de la foto 7 del Mirador» (para la vista previa). */
  origin: string
}

async function priceOf(ctx: ActionCtx, model: string) {
  const [p] = await ctx.deps.data.withSystem(
    (tx) =>
      tx
        .select()
        .from(aiModelPrices)
        .where(and(eq(aiModelPrices.provider, 'gemini'), eq(aiModelPrices.model, model))),
    { readOnly: true },
  )
  return p ?? null
}

/** Genera una vista previa por formato pedido (o una, conservando el formato) y las envía. */
export async function generatePreviews(
  ctx: ActionCtx,
  config: CopilotImagesConfig,
  spec: GenSpec,
): Promise<QueryResult> {
  const tenantId = ctx.scope.auth.tenant.id
  const ai = ctx.deps.integrations.ai.images
  if (!ai) return fail(AI_DOWN, 'ai_unavailable')
  const models = await resolveImageModels(ctx.deps)
  const free = spec.plan.fit === 'crop' && spec.plan.formatOnly && spec.mode === 'edit'
  if (!models && !free) return fail(NO_MODEL, 'not_supported')
  const ratios: (string | null)[] = spec.plan.ratios.length ? spec.plan.ratios : [null]
  const used = await imagesUsed(ctx.deps, { tenantId, memberId: ctx.member.id, now: ctx.now })
  const left = Math.min(config.memberDaily - used.member, config.tenantDaily - used.tenant)
  if (!free && left < ratios.length) {
    const who =
      config.memberDaily - used.member <= config.tenantDaily - used.tenant
        ? `tu tope de ${config.memberDaily} imágenes por día`
        : `el tope de la inmobiliaria (${config.tenantDaily} imágenes por día)`
    return fail(
      left > 0
        ? `Te quedan ${left} imagen(es) hoy y pediste ${ratios.length}: pídeme menos formatos. No gasté nada.`
        : `Llegaste a ${who} (cuenta las últimas 24 h). No gasté nada; en unas horas sigo.`,
      'daily_limit',
    )
  }
  const thread = { tenantId, chat: ctx.chat.chat, memberId: ctx.member.id }
  // `lines`: lo que falló (va en un texto aparte); `delivered`: lo enviado (memoria del chat).
  const lines: string[] = []
  const delivered: string[] = []
  const lead = ctx.intro?.trim() ?? ''
  let made = 0
  for (const [i, ratio] of ratios.entries()) {
    const started = Date.now()
    let out: Awaited<ReturnType<typeof ai.generate>>
    try {
      out = await ai.generate({
        mode: spec.mode,
        instruction: spec.instruction,
        images: [...(spec.base ? [part(spec.base)] : []), ...spec.refs.map(part)],
        aspect_ratio: ratio,
        fit: ratio ? spec.plan.fit : null,
        format_only: spec.plan.formatOnly,
        image_size: '1K',
        context: spec.context,
        image_models: models,
      })
    } catch (err) {
      const blocked = err instanceof UpstreamError && /IMAGE_BLOCKED/.test(err.message)
      // Lo bloqueado SÍ cuenta para el tope (la llamada se hizo); lo que no salió, no.
      await insertVersion(ctx.deps, {
        ...base(spec, thread, await nextNumber(ctx.deps, thread)),
        status: blocked ? 'blocked' : 'failed',
        aspectRatio: ratio,
      })
      noteStep('copilot_image', 'error', { blocked, ratio })
      lines.push(blocked ? BLOCKED : AI_DOWN)
      if (!made) return fail(lines.join('\n'), blocked ? 'validation' : 'ai_unavailable')
      break
    }
    const id = randomUUID()
    const data = new Uint8Array(Buffer.from(out.image_base64, 'base64'))
    const key = previewKey(tenantId, id, out.mime_type)
    await ctx.deps.storage.put(key, data, out.mime_type)
    const number = await nextNumber(ctx.deps, thread)
    const label = formatLabel(out.aspect_ratio, out.width, out.height)
    const tag = [
      `Vista previa ${number}`,
      label,
      spec.parent ? `basada en la ${spec.parent.number}` : '',
      spec.origin,
    ]
      .filter(Boolean)
      .join(' · ')
    // UN solo mensaje por vista previa: llegaba la imagen y luego un texto
    // que repetía su pie): la introducción va en la primera y las notas y el cierre en la última.
    const last = i === ratios.length - 1
    const free = out.model === 'recorte' && out.note ? ['(Sin IA: no gastó cupo.)'] : []
    const tail = last
      ? [...spec.plan.notes, ...closing(ctx, config, used, made + (free.length ? 0 : 1), number)]
      : []
    const caption = [i === 0 ? lead : '', tag, ...free, ...tail].filter(Boolean).join('\n')
    let messageId: string | null = null
    try {
      const sent = await ctx.channel.provider.sendMedia(ctx.replyTo ?? '', {
        url: ctx.deps.storage.urlFor(key),
        type: 'image',
        caption,
        mimeType: out.mime_type,
      })
      messageId = sent.messageId
    } catch {
      lines.push(`La vista previa ${number} no salió por WhatsApp; pídemela de nuevo.`)
    }
    const price = out.model === 'recorte' ? null : await priceOf(ctx, out.model)
    const tokensIn = out.usage?.tokens_in ?? 0
    const tokensOut = out.usage?.tokens_out ?? 0
    const cost =
      price?.inputPerMTok != null && price.outputPerMTok != null
        ? (tokensIn * Number(price.inputPerMTok) + tokensOut * Number(price.outputPerMTok)) /
          1_000_000
        : null
    await insertVersion(ctx.deps, {
      ...base(spec, thread, number),
      id,
      status: 'preview',
      kind: out.model === 'recorte' ? 'crop' : spec.mode,
      aspectRatio: out.aspect_ratio,
      width: out.width,
      height: out.height,
      storageKey: key,
      mimeType: out.mime_type,
      sizeBytes: data.byteLength,
      model: out.model,
      tokensIn,
      tokensOut,
      costUsd: cost,
      messageId,
    })
    await recordPreviewMessage(ctx, {
      url: ctx.deps.storage.urlFor(key),
      caption,
      memory: `Te envié la ${tag}.`,
      messageId,
      id,
    })
    if (out.model !== 'recorte') {
      await recordAiUsage(ctx.deps, {
        tenantId,
        source: 'copilot',
        leadId: null,
        conversationId: null,
        version: null,
        usage: out.usage ? { ...out.usage, provider: 'gemini', model: out.model } : null,
        tools: [spec.mode === 'edit' ? 'edit_image' : 'create_image'],
        durationMs: Date.now() - started,
        outcome: 'ok',
        timezone: ctx.timezone,
        occurredAt: ctx.now,
      })
      made++
    }
    noteStep('copilot_image', 'ok', { ratio: out.aspect_ratio, model: out.model })
    if (messageId) delivered.push(`Te envié la ${tag}.`)
  }
  return {
    ok: true,
    // Si todo salió, el pie ya lo dijo todo: no hay texto aparte. Si algo falló, se avisa.
    text: lines.length ? [...lines, ...spec.plan.notes].join('\n') : '',
    log: [...delivered, ...lines].join('\n'),
    usedIntro: Boolean(lead) && delivered.length > 0,
  }
}

function base(
  spec: GenSpec,
  t: { tenantId: string; chat: string; memberId: string },
  number: number,
) {
  const chain = [...((spec.parent?.instructions as string[] | undefined) ?? []), spec.instruction]
  return {
    tenantId: t.tenantId,
    memberId: t.memberId,
    chat: t.chat,
    number,
    kind: spec.mode,
    parentId: spec.parent?.id ?? null,
    rootId: spec.parent ? (spec.parent.rootId ?? spec.parent.id) : null,
    sourceKind: spec.sourceKind,
    propertyId: spec.propertyId,
    sourcePosition: spec.sourcePosition,
    sourceUrl: spec.sourceUrl,
    sourceRef: spec.sourceRef,
    instruction: spec.instruction.slice(0, 2000),
    instructions: chain.map((i) => i.slice(0, 500)).slice(-20),
    category: spec.plan.formatOnly ? 'format' : spec.category,
  } as const
}

/** Cómo guardarla (solo en la vista previa 1 del hilo) + cuántas quedan si está cerca del tope (≤ 5). */
function closing(
  ctx: ActionCtx,
  config: CopilotImagesConfig,
  used: { member: number; tenant: number },
  made: number,
  number: number,
): string[] {
  const save = ctx.member.canEdit
    ? 'Para guardarla dime «reemplaza la foto N», «agrégala al final» o «déjala de portada» (y el apartamento); o pídeme más retoques sobre ella.'
    : 'Puedes pedirme más retoques sobre ella. Para guardarla en una publicación hace falta el nivel «Consultar y hacer cambios».'
  const left = Math.min(
    config.memberDaily - used.member - made,
    config.tenantDaily - used.tenant - made,
  )
  return [
    ...(number === 1 ? [save] : []),
    ...(left <= 5 ? [`Te quedan ${Math.max(left, 0)} imagen(es) con IA hoy.`] : []),
  ]
}

/** La vista previa queda en el hilo de la persona (Bandeja › Copiloto) y se reconoce al citarla. */
async function recordPreviewMessage(
  ctx: ActionCtx,
  a: { url: string; caption: string; memory: string; messageId: string | null; id: string },
) {
  await ctx.deps.data.withSystem((tx) =>
    tx.insert(copilotMessages).values({
      tenantId: ctx.scope.auth.tenant.id,
      chat: ctx.chat.chat,
      channelId: ctx.channel.row.id,
      direction: 'out',
      memberId: ctx.member.id,
      providerMessageId: a.messageId,
      text: null,
      // La IA recuerda qué vista previa envió (`chatHistory` lee la memoria aunque no haya texto).
      memoryText: a.memory,
      attachment: { type: 'ai_image', url: a.url, caption: a.caption, imageId: a.id },
      status: 'sent',
      createdAt: ctx.deps.integrations.clock.now(),
    }),
  )
}
