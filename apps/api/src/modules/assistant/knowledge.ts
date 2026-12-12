import {
  type AssistantNodes,
  KNOWLEDGE_PRECISION_THRESHOLD,
  type KnowledgeMatch,
} from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { documents, owners } from '../../db/schema'
import type { AiClient } from '../../integrations/ai/client'
import { filterOutgoing } from '../messaging/output-filter'
import { hybridSearch } from './knowledge-search'

/*
 * Conocimiento (RAG) del turno según el nodo Conocimiento (ASISTENTE-CONFIGURABLE.md §9.1):
 * umbral por precisión (estricta 0,65 · normal 0,50 · amplia 0,40), `top_k` fragmentos y tope de
 * `max_context_chars`; apagado = sin conocimiento. búsqueda híbrida (`knowledge-search.ts`)
 * y precarga solo de lo seguro cuando la IA tiene la herramienta (`knowledge-turn.ts`).
 *
 * (SEC-29), dos barreras:
 *  1. Solo documentos `ready`, del propio tenant (RLS + filtro explícito) y MARCADOS para el
 *     Empleado IA (`documents.visible_to_bot`, interruptor de Configuración › Conocimiento: apagar
 *     uno aplica en el siguiente mensaje, sin reprocesar).
 *  2. Antes de llegar al modelo, cada fragmento pasa por `redactKnowledge`: los detectores del
 *     filtro de salida (teléfonos, correos, cédulas/NIT, coordenadas, claves y nombres de
 *     propietarios → `[dato privado]`) y las frases con cifras internas (comisión, precio mínimo,
 *     margen de negociación, honorarios → `[dato interno]`).
 * La misma función sirve al pipeline, al chat de prueba y a "Probar búsqueda"
 * (`knowledge/search-test`): lo que el panel muestra es exactamente lo que vería el modelo.
 */

export type KnowledgeNode = AssistantNodes['knowledge']

export interface KnowledgeChunk {
  documentId: string
  documentName: string
  similarity: number
  content: string
  /** Cabe en `max_context_chars` (entra al contexto del turno). */
  used: boolean
  /** coincidió por significado y palabras, solo significado o solo palabras. */
  match: KnowledgeMatch
}

export interface KnowledgeResult {
  enabled: boolean
  threshold: number
  topK: number
  maxContextChars: number
  chunks: KnowledgeChunk[]
  /** Texto que recibe la IA (`rag_context`) o null. */
  context: string | null
  usedChars: number
  /** Hay documentos listos y visibles para el Empleado IA (si no, la herramienta sobra). */
  hasDocuments: boolean
}

const SEPARATOR = '\n---\n'
const QUERY_MAX_CHARS = 2000

/** Consulta: lo que escribió el cliente + palabras clave del perfil (operación, zona, tipo). */
export function knowledgeQuery(text: string, profile: Record<string, unknown> = {}): string {
  const words: string[] = []
  for (const key of ['operation_type', 'city', 'zones', 'property_types']) {
    const v = profile[key]
    if (typeof v === 'string') words.push(v)
    else if (Array.isArray(v)) words.push(...v.filter((x): x is string => typeof x === 'string'))
  }
  return [text.trim(), words.join(' ')].filter(Boolean).join('\n').slice(0, QUERY_MAX_CHARS)
}

export const INTERNAL_MASK = '[dato interno]'

/** Cifras internas del negocio: nunca son para el cliente (aunque estén en un documento). */
const INTERNAL_RE =
  /comisi[oó]n|precio\s+m[ií]nimo|valor\s+m[ií]nimo|m[ií]nimo\s+(?:aceptable|a\s+aceptar|del\s+propietario)|piso\s+de\s+negociaci|margen|honorarios|utilidad|costo\s+interno|descuento\s+m[aá]ximo|hasta\s+d[oó]nde\s+(?:baja|bajar)/iu
const SENTENCE_BREAK = /(?<=[.!?…;])(?=\s)/u

/** Quita las frases que traen una cifra interna (comisión, precio mínimo, margen…). */
export function redactInternal(text: string): string {
  return text
    .split('\n')
    .map((line) =>
      line
        .split(SENTENCE_BREAK)
        .map((sentence) => {
          if (!INTERNAL_RE.test(sentence) || !/\d/.test(sentence)) return sentence
          return `${sentence.match(/^\s*/)?.[0] ?? ''}${INTERNAL_MASK}`
        })
        .join(''),
    )
    .join('\n')
}

/** Un fragmento de conocimiento tal como puede verlo el modelo (SEC-29). */
export function redactKnowledge(content: string, ownerNames: string[]): string {
  return filterOutgoing(redactInternal(content), { privateNames: ownerNames }).text
}

/** Nombres de los propietarios del tenant (nunca salen ni llegan al modelo). */
export async function ownerNames(tx: Tx, tenantId: string): Promise<string[]> {
  const rows = await tx
    .select({ name: owners.name })
    .from(owners)
    .where(eq(owners.tenantId, tenantId))
    .limit(2000)
  return rows.map((r) => r.name).filter((n): n is string => Boolean(n))
}

/**
 * Busca los fragmentos del conocimiento para `query` con la configuración del nodo (búsqueda
 * HÍBRIDA, significado + palabras con fusión RRF, `knowledge-search.ts`). `run` abre la
 * transacción RLS que corresponda (bot en el pipeline y la pasarela, admin en el panel).
 */
export async function retrieveKnowledge(
  deps: { ai: Pick<AiClient, 'embeddings'>; run: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T> },
  tenantId: string,
  query: string,
  node: Pick<KnowledgeNode, 'enabled' | 'precision' | 'top_k' | 'max_context_chars'>,
): Promise<KnowledgeResult> {
  const threshold = KNOWLEDGE_PRECISION_THRESHOLD[node.precision]
  const empty: KnowledgeResult = {
    enabled: node.enabled,
    threshold,
    topK: node.top_k,
    maxContextChars: node.max_context_chars,
    chunks: [],
    context: null,
    usedChars: 0,
    hasDocuments: false,
  }
  if (!node.enabled) return empty
  const [doc] = await deps.run((tx) =>
    tx
      .select({ id: documents.id })
      .from(documents)
      .where(
        and(
          eq(documents.tenantId, tenantId),
          eq(documents.status, 'ready'),
          eq(documents.visibleToBot, true),
        ),
      )
      .limit(1),
  )
  if (!doc) return empty
  const withDocs = { ...empty, hasDocuments: true }
  const text = query.slice(0, QUERY_MAX_CHARS)
  if (!text.trim()) return withDocs
  // Sin embedding (el proveedor falló) sigue la búsqueda por palabras: nunca rompe el turno.
  const vector = await deps.ai
    .embeddings([text], 'query')
    .then(([v]) => v ?? null)
    .catch(() => null)
  const { rows, names } = await deps.run(async (tx) => ({
    rows: await hybridSearch(tx, {
      tenantId,
      query: text,
      vector,
      threshold,
      topK: node.top_k,
      allowTextOnly: node.precision !== 'strict',
    }),
    names: await ownerNames(tx, tenantId),
  }))
  const chunks = rows.map((r) => ({
    documentId: r.document_id,
    documentName: r.filename,
    similarity: Math.round(r.similarity * 1000) / 1000,
    content: redactKnowledge(r.content, names),
    used: false,
    match: r.match,
  }))
  const packed = packContext(chunks, node.max_context_chars)
  return {
    ...withDocs,
    chunks: packed.chunks,
    context: packed.context,
    usedChars: packed.usedChars,
  }
}

/**
 * Arma el texto del contexto con los fragmentos en orden hasta `maxChars` (marca `used`). El mejor
 * siempre entra (cortado al tope si es más largo que todo el contexto).
 */
export function packContext(
  chunks: KnowledgeChunk[],
  maxChars: number,
): { chunks: KnowledgeChunk[]; context: string | null; usedChars: number } {
  let usedChars = 0
  const parts: string[] = []
  const out = chunks.map((c) => {
    const cost = c.content.length + (parts.length ? SEPARATOR.length : 0)
    const used = usedChars + cost <= maxChars || parts.length === 0
    if (used) {
      const piece = c.content.slice(0, maxChars - usedChars)
      usedChars += piece.length + (parts.length ? SEPARATOR.length : 0)
      parts.push(piece)
    }
    return { ...c, used }
  })
  return { chunks: out, context: parts.length ? parts.join(SEPARATOR) : null, usedChars }
}
