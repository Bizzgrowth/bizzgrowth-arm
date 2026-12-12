import { MousePointerClick } from 'lucide-react'
import { KnowledgeSearchTest } from '../components/knowledge-search-test'
import { type TargetOption, TestChatPanel } from './test-chat-panel'
import { TraceView } from './trace-view'
import { useTestChat } from './use-test-chat'

/** Pestaña «Probar»: el chat, la traza de la respuesta elegida y la prueba de búsqueda. */
export function TestView({ options }: { options: TargetOption[] }) {
  const chat = useTestChat()
  const selected = chat.messages.find((m) => m.id === chat.selectedId && m.role === 'assistant')
  return (
    <div className="grid grid-cols-1 gap-5 ac-test-grid">
      <TestChatPanel options={options} className="ac-chat-full" />
      <div className="grid content-start gap-5">
        <section
          aria-labelledby="trace-title"
          className="grid gap-3 rounded-2xl border bg-card p-4"
        >
          <h3 id="trace-title" className="font-semibold text-sm">
            Qué pasó en esta respuesta
          </h3>
          {selected && selected.role === 'assistant' ? (
            <TraceView trace={selected.result.trace} fallback={selected.result.fallback} />
          ) : (
            <p className="flex items-start gap-2 text-muted-foreground text-xs">
              <MousePointerClick className="size-4 shrink-0" aria-hidden="true" />
              Envía un mensaje y elige una respuesta para ver qué hizo el Empleado IA, qué leyó y si
              pasaría a un asesor.
            </p>
          )}
        </section>
        <KnowledgeSearchTest config={chat.target} />
      </div>
    </div>
  )
}
