import {
  BaseEdge,
  EdgeLabelRenderer,
  type EdgeProps,
  getBezierPath,
  Handle,
  type NodeProps,
  Position,
} from '@xyflow/react'
import { memo } from 'react'
import { cn } from '@/lib/utils'
import { NodeCard } from '../components/node-card'
import type { CanvasEdge, CanvasNode } from './layout'

/*
 * Piezas propias del lienzo: la tarjeta del nodo (con anclas ocultas: nadie conecta a mano), la
 * etiqueta de cada fila y la conexión con su etiqueta clicable (abre el nodo que la gobierna).
 */

const hidden = '!size-1.5 !min-h-0 !min-w-0 !border-0 !bg-transparent'

type AssistantFlowNode = Extract<CanvasNode, { type: 'assistant' }>
type LaneFlowNode = Extract<CanvasNode, { type: 'lane' }>

export const AssistantFlowNodeView = memo(function AssistantFlowNodeView({
  data,
}: NodeProps<AssistantFlowNode>) {
  return (
    <div className="nodrag nopan">
      <Handle
        type="target"
        id="l"
        position={Position.Left}
        isConnectable={false}
        className={hidden}
      />
      <Handle
        type="target"
        id="t"
        position={Position.Top}
        isConnectable={false}
        className={hidden}
      />
      <Handle
        type="target"
        id="b-in"
        position={Position.Bottom}
        isConnectable={false}
        className={hidden}
      />
      <Handle
        type="target"
        id="r-in"
        position={Position.Right}
        isConnectable={false}
        className={hidden}
      />
      <NodeCard
        id={data.id}
        config={data.config}
        selected={data.selected}
        changed={data.changed}
        onSelect={data.onSelect}
      />
      <Handle
        type="source"
        id="r"
        position={Position.Right}
        isConnectable={false}
        className={hidden}
      />
      <Handle
        type="source"
        id="t"
        position={Position.Top}
        isConnectable={false}
        className={hidden}
      />
      <Handle
        type="source"
        id="b"
        position={Position.Bottom}
        isConnectable={false}
        className={hidden}
      />
      <Handle
        type="source"
        id="l-out"
        position={Position.Left}
        isConnectable={false}
        className={hidden}
      />
    </div>
  )
})

export const LaneNodeView = memo(function LaneNodeView({ data }: NodeProps<LaneFlowNode>) {
  return (
    <div className="pointer-events-none flex items-baseline gap-2 whitespace-nowrap">
      <span className="font-semibold text-[0.7rem] text-foreground/80 uppercase tracking-wider">
        {data.title}
      </span>
      <span className="text-[0.7rem] text-muted-foreground">{data.description}</span>
    </div>
  )
})

export const FlowEdgeView = memo(function FlowEdgeView({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  data,
}: EdgeProps<CanvasEdge>) {
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    curvature: 0.35,
  })
  const sequence = data?.kind === 'sequence'
  const muted = data?.muted ?? false
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        interactionWidth={16}
        style={{
          stroke: sequence ? 'var(--color-primary)' : 'var(--color-muted-foreground)',
          strokeWidth: sequence ? 2 : 1.25,
          strokeDasharray: sequence ? undefined : '5 5',
          opacity: muted ? 0.18 : sequence ? 0.7 : 0.4,
          transition: 'opacity 200ms ease',
        }}
      />
      {data?.label && (
        <EdgeLabelRenderer>
          <button
            type="button"
            tabIndex={-1}
            onClick={() => data.onSelect(data.governedBy)}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            className={cn(
              'nodrag nopan pointer-events-auto absolute max-w-24 rounded-lg border bg-card px-2 py-1 text-center font-medium text-[0.65rem] leading-tight shadow-xs transition-colors hover:border-ring/50 hover:text-foreground',
              muted ? 'text-muted-foreground/70' : 'text-muted-foreground',
            )}
          >
            {data.label}
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  )
})
