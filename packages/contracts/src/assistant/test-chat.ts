import { z } from 'zod'
import { assistantTraceSchema } from '../assistant-trace'
import { uuidSchema } from '../common'
import { assistantTestVoiceSchema } from '../voice'
import { ASSISTANT_RUNTIME_MODES } from './runtime'

/*
 * "Probar" del módulo del asistente (ASISTENTE-CONFIGURABLE.md §11; `assistant:configure`):
 *   POST /v1/assistant/test-chat            AssistantTestChatInput → AssistantTestChatResult
 *   POST /v1/assistant/test-chat/reset      {} → { reset: true }
 *   POST /v1/assistant/knowledge/search-test AssistantSearchTestInput → AssistantSearchTestResult
 * Misma construcción del turno que producción (bloque del asistente, RAG, herramientas, filtro de
 * salida y aviso de privacidad) con el BORRADOR, la publicada o una versión elegida, en MODO
 * PRUEBA: no se envía nada por ningún canal y las herramientas que escriben se ejecutan dentro
 * de una transacción que se deshace (`simulated: true`): no queda ninguna fila.
 */

/** Qué configuración se prueba: el borrador, la publicada o el id de una versión. */
export const assistantTestTargetSchema = z
  .union([z.enum(['draft', 'published']), uuidSchema])
  .default('draft')
export type AssistantTestTarget = z.output<typeof assistantTestTargetSchema>

export const ASSISTANT_TEST_MESSAGE_MAX = 2000

export const assistantTestChatInputSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, 'Escribe un mensaje')
    .max(ASSISTANT_TEST_MESSAGE_MAX, `Máximo ${ASSISTANT_TEST_MESSAGE_MAX} caracteres`),
  config: assistantTestTargetSchema,
  /** probar la voz aunque no toque por el porcentaje o el audio del cliente. */
  forceVoice: z.boolean().optional(),
  /** Nombre del cliente de prueba. */
  contactName: z.string().trim().min(1).max(80).optional(),
  /**
   * Perfil del cliente de prueba (memoria): reemplaza el de la sesión para probar que el
   * asistente no repregunta lo que ya sabe. Mismas claves que `memory.profile` de la IA.
   */
  profile: z
    .record(z.string(), z.unknown())
    .refine((p) => JSON.stringify(p).length <= 4000, 'El perfil de prueba es demasiado grande')
    .optional(),
})
export type AssistantTestChatInput = z.infer<typeof assistantTestChatInputSchema>

const versionRefSchema = z.object({
  id: uuidSchema.nullable(),
  number: z.number().int().positive().nullable(),
  mode: z.enum(ASSISTANT_RUNTIME_MODES),
})

export const assistantTestToolSchema = z.object({
  name: z.string(),
  success: z.boolean(),
  durationMs: z.number().int().nonnegative().nullable(),
  /** Resumen de la IA ("cita creada sáb 10:00"); en prueba el efecto es simulado. */
  summary: z.string().nullable(),
})

export const assistantTestTraceSchema = z.object({
  version: versionRefSchema,
  /** Siempre true: lo que escribieron las herramientas se deshizo. */
  simulated: z.literal(true),
  tools: z.array(assistantTestToolSchema),
  rag: z.object({
    chunks: z.number().int().nonnegative(),
    bestScore: z.number().nullable(),
    documents: z.array(z.string()),
  }),
  filter: z.object({
    /** Datos privados enmascarados (teléfonos, correos, nombres de propietarios…). */
    masked: z.number().int().nonnegative(),
    kinds: z.array(z.string()),
    /** Oraciones quitadas por "Nunca decir" con bloqueo (nodo Reglas). */
    blockedSentences: z.number().int().nonnegative(),
  }),
  usage: z
    .object({
      model: z.string(),
      tokensIn: z.number().int().nonnegative(),
      tokensOut: z.number().int().nonnegative(),
      tokensThought: z.number().int().nonnegative(),
      tokensCached: z.number().int().nonnegative(),
      rounds: z.number().int().nonnegative(),
      toolCalls: z.number().int().nonnegative(),
      deadlineHit: z.boolean(),
    })
    .nullable(),
  /** En producción se habría escalado a un asesor (contingencia). */
  wouldEscalate: z.boolean(),
  warnings: z.array(z.string()),
  durationMs: z.number().int().nonnegative(),
})
export type AssistantTestTrace = z.infer<typeof assistantTestTraceSchema>

export const assistantTestChatResultSchema = z.object({
  response: z.string(),
  /** Aviso de privacidad (burbuja del sistema) la primera vez de la sesión; si no, null. */
  privacyNotice: z.string().nullable(),
  media: z.array(z.object({ url: z.string(), mediaType: z.enum(['image', 'video']) })),
  fallback: z.boolean(),
  trace: assistantTestTraceSchema,
  historyCount: z.number().int().nonnegative(),
  /**
   * la misma traza plegable de la Bandeja («Pensó 6 s · 3 pasos ›» o «Decidió no
   * responder»), para el chat de prueba.
   */
  turnTrace: assistantTraceSchema,
  /** respuesta por voz (reproductor + transcripción); null si la voz está apagada. */
  voice: assistantTestVoiceSchema.nullable(),
})
export type AssistantTestChatResult = z.infer<typeof assistantTestChatResultSchema>

export const assistantTestChatResetSchema = z.object({}).default({})
export const assistantTestChatResetResultSchema = z.object({ reset: z.literal(true) })

export const assistantSearchTestInputSchema = z.object({
  query: z.string().trim().min(2, 'Escribe una pregunta').max(500, 'Máximo 500 caracteres'),
  config: assistantTestTargetSchema,
})
export type AssistantSearchTestInput = z.infer<typeof assistantSearchTestInputSchema>

/** cómo coincidió un fragmento en la búsqueda híbrida del Conocimiento. */
export const KNOWLEDGE_MATCHES = ['both', 'vector', 'text'] as const
export type KnowledgeMatch = (typeof KNOWLEDGE_MATCHES)[number]

export const assistantSearchTestResultSchema = z.object({
  /** Nodo Conocimiento encendido en esa configuración. */
  enabled: z.boolean(),
  threshold: z.number(),
  topK: z.number().int().positive(),
  maxContextChars: z.number().int().positive(),
  results: z.array(
    z.object({
      documentId: uuidSchema,
      documentName: z.string(),
      similarity: z.number(),
      /** Texto del fragmento tal como llegaría al asistente (con datos privados enmascarados). */
      content: z.string(),
      /** Entra en el contexto del turno (cabe en `maxContextChars`). */
      used: z.boolean(),
      /**
       * Búsqueda híbrida: por qué apareció. `both` = por significado Y por palabras;
       * `vector` = solo por significado; `text` = solo por palabras (texto completo).
       */
      match: z.enum(KNOWLEDGE_MATCHES).optional(),
    }),
  ),
  usedChars: z.number().int().nonnegative(),
})
export type AssistantSearchTestResult = z.infer<typeof assistantSearchTestResultSchema>
