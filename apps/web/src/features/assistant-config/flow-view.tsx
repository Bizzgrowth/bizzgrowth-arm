import type { AssistantNodeId, AssistantState } from '@inmobiliaria/contracts'
import { MessageSquareText, PanelRightClose } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { NodeList } from './components/node-list'
import { type TargetOption, TestChatPanel } from './test-chat/test-chat-panel'
import { useMediaQuery } from './use-media-query'

// El lienzo (y `@xyflow/react`) se descarga SOLO aquí y solo en pantallas ≥ 1024 px (debajo, la lista).
const AssistantCanvas = lazy(() => import('./canvas/assistant-canvas'))

/**
 * Pestaña «Flujo»: el lienzo de nodos (lista en el celular) y, en pantallas anchas, el chat de
 * prueba al lado para ajustar y probar sin cambiar de pestaña.
 */
export function FlowView({
  state,
  selected,
  onSelect,
  testOptions,
}: {
  state: AssistantState
  selected: AssistantNodeId | null
  onSelect: (id: AssistantNodeId) => void
  testOptions: TargetOption[]
}) {
  const wide = useMediaQuery('(min-width: 1024px)')
  const docked = useMediaQuery('(min-width: 1280px)')
  const [chatOpen, setChatOpen] = useState(false)
  const showChat = docked && chatOpen
  return (
    <div className={cn('grid grid-cols-1 gap-5', showChat && 'ac-flow-docked')}>
      <div className="grid min-w-0 content-start gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground text-sm">
            {wide
              ? 'Haz clic en un paso para ajustarlo. Las flechas son el orden sugerido; el Empleado IA decide en cada conversación.'
              : 'Toca un paso para ajustarlo. El Empleado IA decide el orden en cada conversación.'}
          </p>
          {docked && (
            <Button variant="ghost" size="sm" onClick={() => setChatOpen((o) => !o)}>
              {chatOpen ? <PanelRightClose /> : <MessageSquareText />}
              {chatOpen ? 'Ocultar el chat' : 'Probar al lado'}
            </Button>
          )}
        </div>
        {wide ? (
          <Suspense fallback={<Skeleton className="ac-canvas w-full rounded-2xl" />}>
            <AssistantCanvas
              config={state.draft}
              selected={selected}
              changedNodes={state.changedNodes}
              onSelect={onSelect}
            />
          </Suspense>
        ) : (
          <NodeList
            config={state.draft}
            changedNodes={state.changedNodes}
            selected={selected}
            onSelect={onSelect}
          />
        )}
        {wide && <Legend />}
      </div>
      {showChat && (
        <TestChatPanel
          compact
          options={testOptions}
          className="ac-chat-docked sticky top-20 self-start"
        />
      )}
    </div>
  )
}

function Legend() {
  return (
    <ul
      className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-muted-foreground text-xs"
      aria-label="Leyenda"
    >
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className="h-0.5 w-6 rounded-full bg-primary/70" />
        Orden sugerido
      </li>
      <li className="flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="w-6 border-muted-foreground/60 border-t border-dashed"
        />
        Aplica en cualquier paso
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className="size-2 rounded-full bg-warning" />
        Cambios sin publicar
      </li>
    </ul>
  )
}
