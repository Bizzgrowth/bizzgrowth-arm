import {
  ASSISTANT_NODES,
  type AssistantConfig,
  type AssistantNodeGroup,
  type AssistantNodeId,
} from '@inmobiliaria/contracts'
import { m } from 'motion/react'
import { staggerContainer, staggerItem } from '@/motion/presets'
import { GROUP_COPY } from '../copy'
import { NodeCard } from './node-card'

const ORDER: AssistantNodeGroup[] = ['frame', 'flow', 'transversal']

/**
 * Vista de LISTA (celular y tableta, < 1024 px: ahí el lienzo quedaría ilegible): los mismos
 * nodos y el mismo panel que el lienzo, en orden de la conversación y agrupados. Sin la librería
 * del lienzo (no se descarga en el celular).
 */
export function NodeList({
  config,
  changedNodes,
  selected,
  onSelect,
}: {
  config: AssistantConfig
  changedNodes: readonly AssistantNodeId[]
  selected: AssistantNodeId | null
  onSelect: (id: AssistantNodeId) => void
}) {
  return (
    <div className="grid gap-6" data-testid="assistant-node-list">
      {ORDER.map((group) => {
        const nodes = ASSISTANT_NODES.filter((n) => n.group === group)
        if (group === 'flow') nodes.sort((a, b) => a.position.x - b.position.x)
        return (
          <section key={group} aria-labelledby={`nodes-${group}`} className="grid gap-2.5">
            <div className="grid gap-0.5">
              <h3 id={`nodes-${group}`} className="font-semibold text-sm">
                {GROUP_COPY[group].title}
              </h3>
              <p className="text-muted-foreground text-xs">{GROUP_COPY[group].description}</p>
            </div>
            <m.ol
              variants={staggerContainer(0.04)}
              initial="hidden"
              animate="visible"
              className="grid gap-2.5 sm:grid-cols-2 md:grid-cols-3"
            >
              {nodes.map((n, i) => (
                <m.li key={n.id} variants={staggerItem} className="relative">
                  {group === 'flow' && i > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-2.5 left-7 h-2.5 w-px bg-border sm:hidden"
                    />
                  )}
                  <NodeCard
                    id={n.id}
                    config={config}
                    variant="list"
                    selected={selected === n.id}
                    changed={changedNodes.includes(n.id)}
                    onSelect={onSelect}
                  />
                </m.li>
              ))}
            </m.ol>
          </section>
        )
      })}
    </div>
  )
}
