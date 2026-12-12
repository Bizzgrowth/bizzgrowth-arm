import { newChatResultSchema } from '@inmobiliaria/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, MessagesSquare, Send } from 'lucide-react'
import { type KeyboardEvent, useState } from 'react'
import { formatPhone } from '@/components/shared/phone-input'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Textarea } from '@/components/ui/textarea'
import { api } from '@/lib/api-client'
import { inboxKeys, upsertCachedItem } from '../queries'

/*
 * Chat nuevo ABIERTO SIN MENSAJE (como WhatsApp: abres el chat y escribes cuando quieras). Es
 * provisional: no existe en la base hasta enviar el primer mensaje; ahí se crea el chat (el
 * CONTACTO, a nombre de quien lo inició, con el asistente apagado: `POST /v1/inbox/new-chat`) y se
 * abre el chat real. Se registra como lead cuando la persona responda. Si se cierra sin
 * escribir, no queda nada registrado.
 */

export interface PendingChatDraft {
  phone: string
  numberId?: string
  name?: string
  /** Nombre de perfil que dio el proveedor (solo para mostrar). */
  profileName?: string | null
}

export function PendingChat({
  draft,
  onCancel,
  onCreated,
}: {
  draft: PendingChatDraft
  onCancel: () => void
  onCreated: (conversationId: string) => void
}) {
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const title = draft.name || draft.profileName || formatPhone(draft.phone)
  const send = useMutation({
    mutationFn: (content: string) =>
      api.post(
        '/v1/inbox/new-chat',
        {
          phone: draft.phone,
          numberId: draft.numberId,
          text: content,
          name: draft.name || undefined,
          dataAuthorization: true,
        },
        { schema: newChatResultSchema },
      ),
    meta: { successMessage: 'Mensaje enviado: el chat queda con el Empleado IA apagado' },
    onSuccess: (res) => {
      if (!upsertCachedItem(qc, res.item))
        void qc.invalidateQueries({ queryKey: inboxKeys.lists() })
      void qc.invalidateQueries({ queryKey: inboxKeys.countsAll() })
      onCreated(res.conversationId)
    },
  })
  const submit = () => {
    const content = text.trim()
    if (!content || send.isPending) return
    send.mutate(content)
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <section
      aria-label={`Chat nuevo con ${title}`}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <header className="flex items-center gap-3 border-b px-3 py-2.5">
        <Button
          variant="ghost"
          size="icon"
          className="shrink-0"
          onClick={onCancel}
          aria-label="Cerrar el chat nuevo"
        >
          <ArrowLeft />
        </Button>
        <span className="grid min-w-0 flex-1">
          <span className="truncate font-display font-semibold leading-tight">{title}</span>
          <span className="truncate text-muted-foreground text-xs">
            WhatsApp · chat nuevo · {formatPhone(draft.phone)}
          </span>
        </span>
      </header>
      <div className="flex flex-1 items-center justify-center bg-muted/20 p-4">
        <EmptyState
          icon={MessagesSquare}
          title="Aún no hay mensajes"
          description="Escribe el primero cuando quieras. Al enviarlo se crea el chat a tu nombre con el Empleado IA apagado, y se registrará como lead cuando responda. Si cierras sin escribir, no se guarda nada."
        />
      </div>
      <div className="grid gap-2 border-t bg-background p-3">
        <div className="flex items-end gap-2">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            rows={1}
            maxLength={4096}
            autoFocus
            placeholder="Escribe un mensaje…"
            aria-label="Primer mensaje"
            className="max-h-40 min-h-10 resize-none rounded-xl"
          />
          <Button
            size="icon"
            className="size-10 shrink-0 rounded-xl"
            onClick={submit}
            disabled={!text.trim() || send.isPending}
            aria-label="Enviar mensaje"
          >
            <Send />
          </Button>
        </div>
        <p className="text-[0.6875rem] text-muted-foreground max-sm:hidden">
          Enter envía · Mayús+Enter salto de línea
        </p>
      </div>
    </section>
  )
}
