import type { AgentUsage, AiLlmConfig } from './client'

/*
 * contrato de `/images/*` del servicio de IA (apps/ai/app/image_schemas.py). Solo lo usa el
 * copiloto del EQUIPO (nunca el Empleado IA de clientes), después de verificar el permiso de la
 * persona, el interruptor, el tope diario y la política de contenido (actions/image-policy.ts).
 */

export interface AiImagePart {
  data_base64: string
  mime_type: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/heic' | 'image/heif'
}

export interface AiImageGenerateRequest {
  mode: 'edit' | 'create'
  instruction: string
  /** edit: la PRIMERA es la foto a editar; el resto, referencias. create: referencias. */
  images: AiImagePart[]
  /** null = editar conserva el formato de la foto; crear sin formato = 1:1. */
  aspect_ratio: string | null
  fit: 'crop' | 'extend' | null
  /** Solo se pidió el formato: recortar sin IA (costo 0). */
  format_only: boolean
  image_size: '1K' | '2K'
  context: string | null
  /** Cadena de modelos de imagen de la consola y la clave de Gemini (null = entorno). */
  image_models: { models: string[]; api_key: string | null } | null
}

export interface AiImageGenerateResult {
  image_base64: string
  mime_type: string
  width: number
  height: number
  aspect_ratio: string
  model: string
  note: string | null
  usage: AgentUsage | null
}

export interface AiImageAnalyzeRequest {
  image: AiImagePart
  question: string
  /** analyze = describir o revisar · prompt = un prompt de edición listo para copiar. */
  task: 'analyze' | 'prompt'
  /** Cadena de texto/visión configurada (la de la consola; nunca Gemini fijo). */
  llm: AiLlmConfig | null
}

export interface AiImageAnalyzeResult {
  text: string
  usage?: AgentUsage | null
}

/** Mosaico numerado (JPEG) o PDF con las fotos de una publicación: sin IA ni costo (Pillow). */
export interface AiContactSheetRequest {
  photos: (AiImagePart & { position: number })[]
  title: string
  format: 'mosaic' | 'pdf'
}

export interface AiContactSheetResult {
  data_base64: string
  mime_type: string
  width?: number
  height?: number
}

export interface AiImageClient {
  generate(req: AiImageGenerateRequest): Promise<AiImageGenerateResult>
  analyze(req: AiImageAnalyzeRequest): Promise<AiImageAnalyzeResult>
  contactSheet(req: AiContactSheetRequest): Promise<AiContactSheetResult>
}

/** Plazo de una imagen: el modelo tarda 10–20 s (medido) y puede probar el respaldo. */
export const IMAGE_TIMEOUT_MS = 200_000

export function createImageClient(
  call: <T>(path: string, json?: unknown, timeoutMs?: number) => Promise<T>,
): AiImageClient {
  return {
    generate: (req) => call<AiImageGenerateResult>('/images/generate', req, IMAGE_TIMEOUT_MS),
    analyze: (req) => call<AiImageAnalyzeResult>('/images/analyze', req, 90_000),
    contactSheet: (req) => call<AiContactSheetResult>('/images/contact-sheet', req, 90_000),
  }
}
