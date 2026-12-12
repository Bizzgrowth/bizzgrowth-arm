import {
  MONITOR_TEST_PHONES,
  type MonitorChatResult,
  type MonitorTestPhone,
  monitorChatResultSchema,
} from '@inmobiliaria/contracts'
import { useMutation } from '@tanstack/react-query'
import { RotateCcw, Send, Timer, User, Wrench } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { api, isApiError } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import { ease } from '@/motion/presets'

/*
 * Chat de prueba con el agente (`POST /v1/monitor/chat`): mismo agente y prompt que WhatsApp,
 * sin enviar mensajes ni guardar nada en el CRM. El historial vive en la API por teléfono de
 * prueba; "Reiniciar" lo borra (`/chat/reset`).
 */

type Turn =
  | { id: number; who: 'user'; text: string }
  | { id: number; who: 'bot'; result: MonitorChatResult }
  | { id: number; who: 'error'; text: string }

const PHONE_LABELS: Record<MonitorTestPhone, string> = {
  '+test_dashboard': 'Sesión principal',
  '+test_session_1': 'Sesión 1',
  '+test_session_2': 'Sesión 2',
  '+test_session_3': 'Sesión 3',
}

let seq = 0

export function ChatPanel() {
  const [phone, setPhone] = useState<MonitorTestPhone>('+test_dashboard')
  const [turns, setTurns] = useState<Turn[]>([])
  const [text, setText] = useState('')
  const endRef = useRef<HTMLDivElement>(null)

  const send = useMutation({
    mutationFn: (message: string) =>
      api.post('/v1/monitor/chat', { message, phone }, { schema: monitorChatResultSchema }),
    meta: { silentError: true },
    onSuccess: (result) => setTurns((t) => [...t, { id: ++seq, who: 'bot', result }]),
    onError: (e) =>
      setTurns((t) => [
        ...t,
        {
          id: ++seq,
          who: 'error',
          text: isApiError(e) ? e.message : 'No se pudo hablar con el agente',
        },
      ]),
  })
  const reset = useMutation({
    mutationFn: () =>
      api.post(
        '/v1/monitor/chat/reset',
        { phone },
        { schema: z.object({ reset: z.literal(true) }) },
      ),
    meta: { successMessage: 'Conversación de prueba reiniciada' },
    onSuccess: () => setTurns([]),
  })

  useEffect(() => {
    if (turns.length) endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' })
  }, [turns.length])

  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    const message = text.trim()
    if (!message || send.isPending) return
    setTurns((t) => [...t, { id: ++seq, who: 'user', text: message }])
    setText('')
    send.mutate(message)
  }

  return (
    <Card className="grid gap-0 overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
        <div className="grid gap-0.5">
          <p className="font-semibold text-sm">Probar el Empleado IA</p>
          <p className="text-muted-foreground text-xs">
            Mismo agente y prompt que WhatsApp. No envía mensajes ni guarda leads.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select
            value={phone}
            onValueChange={(v) => {
              setPhone(v as MonitorTestPhone)
              setTurns([])
            }}
          >
            <SelectTrigger size="sm" className="w-40" aria-label="Sesión de prueba">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MONITOR_TEST_PHONES.map((p) => (
                <SelectItem key={p} value={p}>
                  {PHONE_LABELS[p]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="sm"
            onClick={() => reset.mutate()}
            loading={reset.isPending}
          >
            {!reset.isPending && <RotateCcw />}
            Reiniciar
          </Button>
        </div>
      </div>
      <div
        className="grid max-h-[28rem] min-h-64 content-start gap-3 overflow-y-auto px-5 py-4"
        aria-live="polite"
      >
        {turns.length === 0 && (
          <EmptyState
            icon={EmployeeIaIcon}
            title="Escribe como si fueras un cliente"
            description="Por ejemplo: «Busco apartamento en arriendo en Laureles con 2 habitaciones»."
          />
        )}
        <AnimatePresence initial={false}>
          {turns.map((t) => (
            <m.div
              key={t.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0, transition: { duration: 0.22, ease: ease.outExpo } }}
              className={cn('flex gap-2', t.who === 'user' && 'flex-row-reverse')}
            >
              <span
                className={cn(
                  'flex size-7 shrink-0 items-center justify-center rounded-full',
                  t.who === 'user'
                    ? 'bg-primary/10 text-primary'
                    : 'bg-muted text-muted-foreground',
                )}
                aria-hidden="true"
              >
                {t.who === 'user' ? (
                  <User className="size-4" />
                ) : (
                  <EmployeeIaIcon className="size-4" />
                )}
              </span>
              <div
                className={cn(
                  'grid max-w-[85%] gap-2 rounded-2xl px-3.5 py-2.5 text-sm',
                  t.who === 'user' && 'bg-primary text-primary-foreground',
                  t.who === 'bot' && 'bg-muted',
                  t.who === 'error' && 'bg-destructive/8 text-destructive',
                )}
              >
                {t.who === 'bot' ? (
                  <>
                    <p className="whitespace-pre-wrap">{t.result.response}</p>
                    {t.result.media.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {t.result.media.map((md) =>
                          md.mediaType === 'image' ? (
                            <img
                              key={md.url}
                              src={md.url}
                              alt=""
                              className="size-16 rounded-lg object-cover"
                              loading="lazy"
                            />
                          ) : (
                            <Badge key={md.url} variant="outline">
                              {md.mediaType === 'video' ? 'Video' : 'Documento'}
                            </Badge>
                          ),
                        )}
                      </div>
                    )}
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
                      <span className="inline-flex items-center gap-1">
                        <Timer className="size-3" aria-hidden="true" />
                        {(t.result.durationMs / 1000).toFixed(1)} s
                      </span>
                      {t.result.toolsUsed.length > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Wrench className="size-3" aria-hidden="true" />
                          {t.result.toolsUsed.join(', ')} ({t.result.toolsOk} ok
                          {t.result.toolsFail ? ` · ${t.result.toolsFail} con error` : ''})
                        </span>
                      )}
                    </p>
                  </>
                ) : (
                  <p className="whitespace-pre-wrap">{t.text}</p>
                )}
              </div>
            </m.div>
          ))}
        </AnimatePresence>
        {send.isPending && (
          <p className="text-muted-foreground text-xs" role="status">
            El Empleado IA está escribiendo…
          </p>
        )}
        <div ref={endRef} />
      </div>
      <form onSubmit={submit} className="flex items-end gap-2 border-t px-5 py-3">
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
          }}
          rows={1}
          maxLength={4000}
          placeholder="Escribe un mensaje de prueba"
          aria-label="Mensaje de prueba"
          className="min-h-10 resize-none"
        />
        <Button
          type="submit"
          size="icon"
          aria-label="Enviar"
          disabled={!text.trim()}
          loading={send.isPending}
        >
          {!send.isPending && <Send />}
        </Button>
      </form>
    </Card>
  )
}
