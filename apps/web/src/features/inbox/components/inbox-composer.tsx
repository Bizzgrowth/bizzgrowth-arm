import type { InboxItem } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { Eye, Hourglass, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { usePermissions } from '@/features/auth/use-permissions'
import { cn } from '@/lib/utils'
import { RichComposer } from '../composer/rich-composer'
import { windowCopy } from '../labels'
import { useSendReopenTemplate } from '../mutations'

/*
 * Compositor de la bandeja con la ventana de 24 h (§6.4): texto libre dentro de la ventana; por
 * QR fuera de ella UN mensaje (o el sugerido); por Meta solo la plantilla; nada si ya se reabrió.
 * Solo con `conversations:write` (solo lectura ve el aviso, sin botones: paridad con la API).
 * El padding derecho en < xl deja libre el botón flotante del asistente IA.
 */

const shell = 'border-t bg-card/95 py-3 pr-[4.75rem] pl-3 backdrop-blur sm:pl-4 xl:pr-4'

export function InboxComposer({ item, canWrite }: { item: InboxItem; canWrite: boolean }) {
  const { can } = usePermissions()
  if (!canWrite) {
    return (
      <div className={cn(shell, 'flex items-center gap-2 text-muted-foreground text-sm')}>
        <Eye className="size-4 shrink-0" aria-hidden="true" />
        Solo lectura: puedes ver la conversación, pero no responder.
      </div>
    )
  }
  if (item.lead.channel === 'whatsapp' && !item.route) {
    return (
      <div className={cn(shell, 'flex flex-wrap items-center gap-2 text-sm')}>
        <span className="text-muted-foreground">No hay un número de WhatsApp conectado.</span>
        {can('whatsapp:manage') && (
          <Link
            to="/conectores"
            search={{ tab: 'channels' }}
            className="font-medium text-primary hover:underline"
          >
            Conectar en Conectores › Canales
          </Link>
        )}
      </div>
    )
  }
  const action = item.window.action
  if (action === 'wait') {
    const copy = windowCopy(item)
    return (
      <div className={cn(shell, 'flex items-start gap-2.5 text-sm')}>
        <Hourglass className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <p>
          <span className="font-medium">{copy.title}.</span>{' '}
          <span className="text-muted-foreground">{copy.detail}</span>
        </p>
      </div>
    )
  }
  if (action === 'reopen_template') return <ReopenTemplate item={item} />
  return (
    <div className={shell}>
      <RichComposer item={item} reopen={action === 'reopen_text'} />
    </div>
  )
}

function ReopenTemplate({ item }: { item: InboxItem }) {
  const send = useSendReopenTemplate(item.conversationId)
  return (
    <div className={cn(shell, 'grid gap-2.5')}>
      <p className="text-sm">
        <span className="font-medium">Pasaron más de 24 h.</span>{' '}
        <span className="text-muted-foreground">
          WhatsApp solo deja retomar con la plantilla aprobada; se envía una vez y luego esperas su
          respuesta.
        </span>
      </p>
      <Button
        className="justify-self-start"
        onClick={() => send.mutate()}
        disabled={send.isPending}
      >
        <RotateCcw /> {send.isPending ? 'Enviando…' : 'Enviar plantilla de reapertura'}
      </Button>
    </div>
  )
}
