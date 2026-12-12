import {
  ASSISTANT_EDGES,
  ASSISTANT_NODE_META,
  ASSISTANT_NODES,
  type AssistantConfig,
  type AssistantEdge,
  type AssistantNodeGroup,
  type AssistantNodeId,
} from '@inmobiliaria/contracts'
import type { Edge, Node } from '@xyflow/react'
import { GROUP_COPY } from '../copy'
import { edgeLabel, isNodeOn } from '../node-summary'

/*
 * Nodos y conexiones del lienzo a partir de `contracts/assistant/nodes.ts` (posiciones fijas, sin
 * distribución automática). Las posiciones se escalan para dejar aire a las etiquetas de las
 * conexiones entre tarjetas de 208 px.
 */

export const CARD_WIDTH = 208
const SCALE_X = 1.12
const SCALE_Y = 1.15

export type AssistantNodeData = {
  id: AssistantNodeId
  config: AssistantConfig
  selected: boolean
  changed: boolean
  onSelect: (id: AssistantNodeId) => void
}
export type LaneData = { title: string; description: string }
export type FlowEdgeData = {
  kind: AssistantEdge['kind']
  governedBy: AssistantNodeId
  label: string | null
  /** Alguno de los dos extremos está apagado: la conexión se atenúa. */
  muted: boolean
  onSelect: (id: AssistantNodeId) => void
}

export type CanvasNode = Node<AssistantNodeData, 'assistant'> | Node<LaneData, 'lane'>
export type CanvasEdge = Edge<FlowEdgeData, 'flow'>

const pos = (id: AssistantNodeId) => {
  const p = ASSISTANT_NODE_META[id].position
  return { x: p.x * SCALE_X, y: p.y * SCALE_Y }
}

/** Fila de cada grupo (la etiqueta va encima de su primera tarjeta). */
const LANES: { group: AssistantNodeGroup; y: number }[] = [
  { group: 'frame', y: 0 },
  { group: 'flow', y: 160 * SCALE_Y },
  { group: 'transversal', y: 360 * SCALE_Y },
]

export function buildNodes(
  config: AssistantConfig,
  selected: AssistantNodeId | null,
  changed: readonly AssistantNodeId[],
  onSelect: (id: AssistantNodeId) => void,
): CanvasNode[] {
  const lanes: CanvasNode[] = LANES.map(({ group, y }) => ({
    id: `lane-${group}`,
    type: 'lane',
    position: { x: 0, y: y - 44 },
    data: GROUP_COPY[group],
    draggable: false,
    selectable: false,
    focusable: false,
  }))
  const cards: CanvasNode[] = ASSISTANT_NODES.map((n) => ({
    id: n.id,
    type: 'assistant',
    position: pos(n.id),
    data: {
      id: n.id,
      config,
      selected: selected === n.id,
      changed: changed.includes(n.id),
      onSelect,
    },
    draggable: false,
    selectable: false,
    focusable: false,
    width: CARD_WIDTH,
  }))
  return [...lanes, ...cards]
}

/** Lado por el que sale y entra cada conexión según la posición relativa de sus nodos. */
function handles(source: AssistantNodeId, target: AssistantNodeId) {
  // Saltan nodos de su misma fila: van por debajo en curva para no cruzar tarjetas.
  if (
    (source === 'welcome' && target === 'search') ||
    (source === 'hours' && target === 'escalation')
  )
    return { sourceHandle: 'b', targetHandle: 'b-in' }
  const a = pos(source)
  const b = pos(target)
  if (Math.abs(a.y - b.y) < 100) {
    return a.x < b.x
      ? { sourceHandle: 'r', targetHandle: 'l' }
      : { sourceHandle: 'l-out', targetHandle: 'r-in' }
  }
  return b.y < a.y
    ? { sourceHandle: 't', targetHandle: 'b-in' }
    : { sourceHandle: 'b', targetHandle: 't' }
}

export function buildEdges(
  config: AssistantConfig,
  onSelect: (id: AssistantNodeId) => void,
): CanvasEdge[] {
  return ASSISTANT_EDGES.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    type: 'flow',
    ...handles(e.source, e.target),
    selectable: false,
    focusable: false,
    data: {
      kind: e.kind,
      governedBy: e.governedBy,
      label: edgeLabel(config, e),
      // El atajo Bienvenida → Búsqueda solo se usa si Calificación está apagada.
      muted:
        e.id === 'welcome->search'
          ? config.nodes.qualification.enabled
          : !isNodeOn(config, e.source) || !isNodeOn(config, e.target),
      onSelect,
    },
  }))
}
