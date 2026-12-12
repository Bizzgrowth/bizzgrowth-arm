import type { Message } from '@inmobiliaria/contracts'
import { NotebookPen } from 'lucide-react'
import { formatTime } from '@/features/properties/format'

/*
 * Nota interna en la conversación (mensajes `system`: pausas del antiabuso, avisos no
 * entregados…). Nunca sale por WhatsApp ni llega a la IA: se distingue a simple vista de lo que
 * vio el cliente (borde punteado, tono de aviso, etiqueta «Nota interna»), centrada y a todo el
 * ancho útil de la conversación.
 */
/** Prefijo que la API pone a sus notas (sirve en vistas previas; aquí ya lo dice la etiqueta). */
const NOTE_PREFIX = /^🛡️\s*Nota interna \(no se envió al cliente\)\.\s*/u

export function InternalNote({ msg }: { msg: Message }) {
  return (
    <div className="flex justify-center py-1.5">
      <aside
        aria-label="Nota interna: el cliente no la ve"
        className="w-full max-w-[92%] rounded-xl border border-warning/50 border-dashed bg-warning/10 px-3 py-2 text-xs sm:max-w-[80%]"
      >
        <p className="mb-1 flex items-center gap-1.5 font-medium text-[0.6875rem] text-muted-foreground uppercase tracking-wide">
          <NotebookPen aria-hidden className="size-3.5 shrink-0 text-warning" />
          <span>Nota interna · el cliente no la ve</span>
          <span className="ml-auto font-normal tabular-nums normal-case tracking-normal">
            {formatTime(msg.createdAt)}
          </span>
        </p>
        <p className="whitespace-pre-wrap break-words text-foreground leading-relaxed">
          {msg.content.replace(NOTE_PREFIX, '')}
        </p>
      </aside>
    </div>
  )
}
