import '@xyflow/react/dist/base.css'
import type { AssistantConfig, AssistantNodeId } from '@inmobiliaria/contracts'
import {
  Background,
  BackgroundVariant,
  Controls,
  type EdgeTypes,
  MarkerType,
  type NodeTypes,
  ReactFlow,
} from '@xyflow/react'
import { useMemo } from 'react'
import { AssistantFlowNodeView, FlowEdgeView, LaneNodeView } from './canvas-parts'
import { buildEdges, buildNodes } from './layout'
import './canvas.css'

/*
 * LIENZO del asistente (paquete E, ASISTENTE-CONFIGURABLE.md §6) con `@xyflow/react` (MIT). Se
 * carga SOLO en `/asistente` y solo en pantallas ≥ 1024 px (import diferido desde la página): no
 * entra al arranque del panel. De solo lectura: nadie arrastra ni conecta nodos (así ningún flujo
 * queda roto); clic o Enter en un nodo, o en la etiqueta de una conexión, abre su panel. La rueda
 * del ratón sigue desplazando la página; el zoom va con los botones o con pellizco.
 */

const nodeTypes: NodeTypes = {
  assistant: AssistantFlowNodeView as NodeTypes[string],
  lane: LaneNodeView as NodeTypes[string],
}
const edgeTypes: EdgeTypes = { flow: FlowEdgeView as EdgeTypes[string] }
const noop = () => {}

export interface AssistantCanvasProps {
  config: AssistantConfig
  selected: AssistantNodeId | null
  changedNodes: readonly AssistantNodeId[]
  onSelect: (id: AssistantNodeId) => void
}

export default function AssistantCanvas({
  config,
  selected,
  changedNodes,
  onSelect,
}: AssistantCanvasProps) {
  const nodes = useMemo(
    () => buildNodes(config, selected, changedNodes, onSelect),
    [config, selected, changedNodes, onSelect],
  )
  const edges = useMemo(() => buildEdges(config, onSelect), [config, onSelect])
  return (
    <div
      className="assistant-canvas ac-canvas w-full overflow-hidden rounded-2xl border bg-muted/25"
      data-testid="assistant-canvas"
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        defaultEdgeOptions={{
          markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
        }}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        // Sin un manejador de clic la librería pone `pointer-events: none` a los nodos no
        // seleccionables; la tarjeta (un botón) es la que abre el panel (clic y teclado).
        onNodeClick={noop}
        panOnDrag
        zoomOnScroll={false}
        zoomOnDoubleClick={false}
        zoomOnPinch
        preventScrolling={false}
        fitView
        fitViewOptions={{ padding: 0.08 }}
        minZoom={0.35}
        maxZoom={1.5}
        aria-label="Lienzo del Empleado IA: pasos y cómo se conectan"
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} />
        <Controls showInteractive={false} position="top-right" aria-label="Zoom del lienzo" />
      </ReactFlow>
    </div>
  )
}
