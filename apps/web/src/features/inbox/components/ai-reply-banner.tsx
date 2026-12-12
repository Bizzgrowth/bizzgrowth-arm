import type { InboxItem } from '@inmobiliaria/contracts'
import { useInfiniteQuery } from '@tanstack/react-query'
import { Loader2, Sparkles, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { messagesInfiniteQuery } from '@/features/leads/queries'
import { useAiReply } from '../mutations'

/*
 * «Responder con IA». Cuando el último mensaje es del cliente y el turno del Empleado
 * IA terminó sin responder (falla del proveedor: clave vencida, sin saldo, plazo; o decidió no
 * responder), la Bandeja lo dice y ofrece volver a correr el turno. La traza «no respondió» ya
 * viaja en el mensaje: aquí se reutiliza, no se duplica. Solo quien puede escribir lo ve,
 * y la API lo exige igual (`conversations:write`).
 */

const FAILED = /la IA falló|Error interno/i

export function AiReplyBanner({ item, canWrite }: { item: InboxItem; canWrite: boolean }) {
  const { data } = useInfiniteQuery(messagesInfiniteQuery(item.conversationId))
  const aiReply = useAiReply(item.conversationId)
  const last = data?.pages[0]?.items.filter((m) => m.role !== 'system').at(-1)
  const trace = last?.assistantTrace
  // Con una persona atendiendo o el asistente pausado a mano no se ofrece (la API tampoco lo
  // permite); la pausa de la escalación por la falla sí.
  const blocked = item.takenBy || (item.botPaused && item.botPausedReason !== 'escalation')
  if (
    !canWrite ||
    blocked ||
    item.status === 'closed' ||
    !last ||
    last.role !== 'user' ||
    last.deletedAt ||
    trace?.outcome !== 'no_reply'
  ) {
    return null
  }
  const failed = FAILED.test(trace.reason ?? '')
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t bg-warning/8 px-4 py-2 text-xs dark:bg-warning/10"
    >
      <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 font-medium text-warning-foreground dark:text-warning">
        <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0">
          {failed
            ? 'El Empleado IA no pudo responder el último mensaje del cliente.'
            : 'El Empleado IA decidió no responder el último mensaje del cliente.'}
        </span>
      </span>
      <Button
        size="sm"
        variant="outline"
        className="h-7 shrink-0 px-2.5"
        disabled={aiReply.isPending}
        onClick={() => aiReply.mutate()}
      >
        {aiReply.isPending ? (
          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
        ) : (
          <Sparkles className="size-3.5" aria-hidden="true" />
        )}
        {aiReply.isPending ? 'Respondiendo…' : 'Responder con IA'}
      </Button>
    </div>
  )
}
