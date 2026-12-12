import { randomUUID } from 'node:crypto'
import {
  COPILOT_IMAGE_RATIOS,
  type CopilotImagesConfigInput,
  type CopilotMember,
  isCopilotImageRatio,
} from '@inmobiliaria/contracts'
import type { CopilotRunRequest } from '../../src/integrations/ai/copilot'
import type {
  AiContactSheetRequest,
  AiImageAnalyzeRequest,
  AiImageGenerateRequest,
} from '../../src/integrations/ai/images'
import { UpstreamError } from '../../src/integrations/http'
import { addMember, type CopilotBench, copilotBench } from './copilot'
import { storedPng } from './image-builders'
import type { Client } from './int-app'

/*
 * Banco de las IMÁGENES CON IA del copiloto: el banco del copiloto + un proveedor de imagen
 * FALSO (determinista, registra cada llamada; puede simular un bloqueo de Google o una caída), el
 * «Modelo para imágenes» configurado en la consola y apartamentos con fotos reales (PNG) en el
 * almacenamiento de prueba. Ninguna llamada sale a Google.
 */

export const IMAGE_MODEL = 'gemini-nano-banana-2.1'

export async function imagesBench() {
  const b = await copilotBench()
  const calls = {
    generate: [] as AiImageGenerateRequest[],
    analyze: [] as AiImageAnalyzeRequest[],
    sheets: [] as AiContactSheetRequest[],
  }
  const state = { blocked: false, down: false }
  b.ai.ai.images = {
    async generate(req) {
      calls.generate.push(req)
      if (state.blocked) {
        throw new UpstreamError('Servicio de IA', 422, 'Servicio de IA: IMAGE_BLOCKED filtros')
      }
      if (state.down) throw new UpstreamError('Servicio de IA', 502, 'Servicio de IA: caído')
      const ratio =
        req.aspect_ratio && isCopilotImageRatio(req.aspect_ratio) ? req.aspect_ratio : '4:3'
      const size = COPILOT_IMAGE_RATIOS[ratio]
      const crop = req.fit === 'crop' && req.format_only
      return {
        image_base64: Buffer.from(
          storedPng(4, 3, () => [calls.generate.length * 20, 90, 160]),
        ).toString('base64'),
        mime_type: 'image/png',
        width: size.w,
        height: size.h,
        aspect_ratio: ratio,
        model: crop ? 'recorte' : IMAGE_MODEL,
        note: null,
        usage: crop
          ? null
          : { tokens_in: 1500, tokens_out: 1550, tokens_thought: 60, model: IMAGE_MODEL },
      }
    },
    async analyze(req) {
      calls.analyze.push(req)
      return {
        text:
          req.task === 'prompt'
            ? 'Sube la exposición; deja todo igual.'
            : 'Sala luminosa y ordenada.',
        usage: { tokens_in: 900, tokens_out: 40, model: 'deepseek-flash', provider: 'deepseek' },
      }
    },
    async contactSheet(req) {
      calls.sheets.push(req)
      return {
        data_base64: Buffer.from(storedPng(4, 4, () => [10, 10, 10])).toString('base64'),
        mime_type: req.format === 'pdf' ? 'application/pdf' : 'image/jpeg',
      }
    },
  }
  await setImageModels(b, [IMAGE_MODEL])
  return { ...b, calls, state }
}

export type ImagesBench = Awaited<ReturnType<typeof imagesBench>>

/** «Modelo para imágenes» de la consola (tabla de plataforma). [] = sin configurar. */
export async function setImageModels(b: CopilotBench, models: string[]) {
  await b.t.admin`delete from public.ai_image_routing`
  for (const [i, model] of models.entries()) {
    await b.t
      .admin`insert into public.ai_image_routing (position, model) values (${i + 1}, ${model})`
  }
}

/** «Imágenes con IA» por el panel (PUT, auditado). */
export async function setImagesConfig(client: Client, config: CopilotImagesConfigInput) {
  const res = await client.put('/v1/tenant/copilot/images', {
    enabled: true,
    memberDaily: 20,
    tenantDaily: 100,
    sendMax: 40,
    previewDays: 30,
    ...config,
  })
  if (res.status !== 200) throw new Error(JSON.stringify(res.body))
}

/** Persona del copiloto con permisos de imágenes (PATCH del panel). */
export async function imageMember(
  client: Client,
  body: {
    name: string
    phone: string
    canEdit?: boolean
    canImages?: boolean
    canAnalyze?: boolean
  },
): Promise<CopilotMember> {
  const m = await addMember(client, {
    name: body.name,
    phone: body.phone,
    canEdit: body.canEdit ?? true,
  })
  const res = await client.patch<CopilotMember>(`/v1/tenant/copilot/members/${m.id}`, {
    canImages: body.canImages ?? true,
    canAnalyze: body.canAnalyze ?? false,
  })
  if (res.status !== 200) throw new Error(JSON.stringify(res.body))
  return res.body.data
}

/** Apartamento con `n` fotos PNG reales en el almacenamiento (URLs públicas de la propiedad). */
export async function propertyWithPhotos(
  b: CopilotBench,
  tenantId: string,
  title: string,
  n: number,
  extra: { description?: string; amenities?: string[] } = {},
) {
  const urls: string[] = []
  for (let i = 1; i <= n; i++) {
    const key = `${tenantId}/properties/${randomUUID()}/image.webp`
    const png = storedPng(4, 3, () => [i * 10, 120, 200])
    urls.push((await b.t.deps.storage.put(key, png, 'image/png')).url)
  }
  const [p] = await b.t.admin<{ id: string }[]>`
    insert into public.properties
      (tenant_id, title, property_type, operation_type, price, city, state, images, description, amenities)
    values (${tenantId}, ${title}, 'apartment', 'sale', 300000000, 'Chía', 'Cundinamarca',
      ${urls}, ${extra.description ?? null}, ${extra.amenities ?? []})
    returning id`
  return { id: p?.id ?? '', urls }
}

export const refOf = (req: CopilotRunRequest, title: string) =>
  String(req.properties.find((p) => p.title === title)?.ref)

/** La IA del copiloto pide UNA consulta (edit_image, create_image…) con estos parámetros. */
export const queryOp =
  (action: string, params: (req: CopilotRunRequest) => Record<string, unknown>) =>
  (req: CopilotRunRequest) => ({
    intent: 'query' as const,
    ops: [{ action, params: params(req) }],
  })

/** La IA propone UNA acción con SÍ (save_image, restore_photo). */
export const actionOp =
  (action: string, params: (req: CopilotRunRequest) => Record<string, unknown>) =>
  (req: CopilotRunRequest) => ({
    intent: 'actions' as const,
    ops: [{ action, params: params(req) }],
  })
