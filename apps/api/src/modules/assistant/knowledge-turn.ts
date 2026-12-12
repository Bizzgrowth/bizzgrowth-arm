import type { AgentRunRequest } from '../../integrations/ai/client'
import { type KnowledgeResult, packContext } from './knowledge'

/*
 * Conocimiento en el turno del Empleado IA: la IA lo PIDE como herramienta
 * (`buscar_conocimiento` → pasarela `search-knowledge`, la misma búsqueda híbrida) cuando lo
 * necesita, en vez de recibir siempre lo que encontró la búsqueda automática.
 *
 * Decisión (ver ASISTENTE-CONFIGURABLE.md §9.1):
 *  - Con la herramienta: la búsqueda automática del mensaje del cliente se hace igual (barata: un
 *    embedding y una consulta) pero solo se PRECARGA lo seguro: los fragmentos que coinciden por
 *    significado Y por palabras (`match = both`). Lo dudoso no se inyecta: la IA ve la instrucción
 *    de buscar y decide con qué palabras. Así una respuesta obvia no espera una ronda más y lo
 *    demás no gasta contexto en cada turno.
 *  - Sin la herramienta (nodo apagado, IA anterior que no la declara): RESPALDO = el
 *    comportamiento anterior (se precarga todo lo que pasó el umbral, hasta `max_context_chars`).
 *  - Sin documentos listos y visibles la herramienta se quita del turno (no hay nada que buscar).
 */

export const KNOWLEDGE_TOOL = 'buscar_conocimiento'

export interface TurnKnowledge {
  /** Lo que ve el turno (traza, monitor): `used`/`context` = lo que se precargó. */
  rag: KnowledgeResult | null
  /** La IA conserva `buscar_conocimiento` en este turno. */
  tool: boolean
}

export function turnKnowledge(
  rag: KnowledgeResult | null,
  tools: readonly string[],
): TurnKnowledge {
  const tool = tools.includes(KNOWLEDGE_TOOL) && Boolean(rag?.hasDocuments)
  if (!rag || !tool) return { rag, tool }
  const sure = rag.chunks.filter((c) => c.match === 'both')
  const packed = packContext(sure, rag.maxContextChars)
  const used = new Set(sure.filter((_c, j) => packed.chunks[j]?.used))
  return {
    tool,
    rag: {
      ...rag,
      chunks: rag.chunks.map((c) => ({ ...c, used: used.has(c) })),
      context: packed.context,
      usedChars: packed.usedChars,
    },
  }
}

/** Aplica la decisión a la petición de `/agent/run` (contexto precargado y lista de herramientas). */
export function applyTurnKnowledge(request: AgentRunRequest, k: TurnKnowledge): void {
  request.rag_context = k.rag?.context ?? null
  const runtime = request.assistant_config
  if (runtime && !k.tool) {
    runtime.tools = runtime.tools.filter((t) => t !== KNOWLEDGE_TOOL)
  }
}
