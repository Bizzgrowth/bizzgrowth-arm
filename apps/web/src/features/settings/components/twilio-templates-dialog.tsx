import {
  type ChannelTemplates,
  channelTemplatesSchema,
  TWILIO_CONTENT_SID_RE,
  WHATSAPP_TEMPLATE_CATALOG,
  type WhatsappChannel,
  type WhatsappTemplateName,
} from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useEffect, useState } from 'react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { api } from '@/lib/api-client'
import { settingsKeys } from '../keys'

/*
 * Content SIDs de Twilio por plantilla. Twilio solo entrega plantillas fuera de la
 * ventana de 24 h si se envían con el Content SID (`HX…`) aprobado en su Content API; sin SID
 * se envía el texto equivalente. Los SID no son secretos, pero viajan cifrados con las
 * credenciales del canal.
 */

const templatesKey = (channelId: string) =>
  [...settingsKeys.whatsapp.all, 'templates', channelId] as const

export function TwilioTemplatesDialog({
  channel,
  onClose,
}: {
  // Solo el id de la vía de Twilio (de `/v1/whatsapp/numbers` o de `/v1/whatsapp/channels`).
  channel: Pick<WhatsappChannel, 'id'> | null
  onClose: () => void
}) {
  return (
    <Dialog open={channel !== null} onOpenChange={(o) => !o && onClose()} dirty="auto">
      <DialogContent className="max-w-2xl">
        {channel && <TemplatesForm key={channel.id} channel={channel} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

function TemplatesForm({
  channel,
  onDone,
}: {
  channel: Pick<WhatsappChannel, 'id'>
  onDone: () => void
}) {
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: templatesKey(channel.id),
    queryFn: ({ signal }) =>
      api.get(`/v1/whatsapp/channels/${channel.id}/templates`, {
        schema: channelTemplatesSchema,
        signal,
      }),
  })
  const [draft, setDraft] = useState<Partial<Record<WhatsappTemplateName, string>>>({})
  useEffect(() => {
    if (query.data) {
      setDraft(
        Object.fromEntries(query.data.templates.map((t) => [t.name, t.contentSid ?? ''])) as Record<
          WhatsappTemplateName,
          string
        >,
      )
    }
  }, [query.data])

  const save = useMutation({
    mutationFn: (contentSids: Partial<Record<WhatsappTemplateName, string | null>>) =>
      api.put(
        `/v1/whatsapp/channels/${channel.id}/templates`,
        { contentSids },
        { schema: channelTemplatesSchema },
      ),
    meta: { successMessage: 'Plantillas de Twilio guardadas' },
    onSuccess: (data: ChannelTemplates) => {
      qc.setQueryData(templatesKey(channel.id), data)
      onDone()
    },
  })

  const invalid = Object.entries(draft).filter(
    ([, v]) => v && !TWILIO_CONTENT_SID_RE.test(v.trim()),
  )
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (invalid.length) return
    save.mutate(
      Object.fromEntries(
        Object.entries(draft).map(([k, v]) => [k, v?.trim() ? v.trim() : null]),
      ) as Partial<Record<WhatsappTemplateName, string | null>>,
    )
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>Plantillas de Twilio</DialogTitle>
        <DialogDescription>
          Pega el Content SID (HX…) de cada plantilla aprobada en Twilio. Sin SID se envía el texto
          equivalente, que WhatsApp solo entrega si el contacto escribió en las últimas 24 horas.
        </DialogDescription>
      </DialogHeader>
      {query.isPending ? (
        <Skeleton className="h-72 w-full rounded-xl" />
      ) : query.isError ? (
        <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : (
        <ul className="grid max-h-[55vh] gap-3 overflow-y-auto pr-1">
          {query.data.templates.map((t) => {
            const meta = WHATSAPP_TEMPLATE_CATALOG[t.name]
            const value = draft[t.name] ?? ''
            const bad = Boolean(value) && !TWILIO_CONTENT_SID_RE.test(value.trim())
            const id = `sid-${t.name}`
            return (
              <li key={t.name} className="grid gap-1.5 rounded-xl border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor={id} className="font-medium text-sm">
                    {meta.label}
                  </label>
                  <code className="text-muted-foreground text-xs">{t.name}</code>
                  <Badge variant="outline">{meta.recipient}</Badge>
                </div>
                <p className="text-muted-foreground text-xs">
                  Variables: {meta.params.map((p, i) => `{{${i + 1}}} ${p}`).join(' · ')}
                  {meta.buttons.length > 0 && ` · Botones: ${meta.buttons.join(', ')}`}
                </p>
                <Input
                  id={id}
                  value={value}
                  onChange={(e) => setDraft((d) => ({ ...d, [t.name]: e.target.value }))}
                  placeholder="HX… (opcional)"
                  aria-invalid={bad || undefined}
                  className="font-mono"
                  spellCheck={false}
                  autoComplete="off"
                />
                {bad && (
                  <p role="alert" className="text-destructive text-xs">
                    Debe empezar por HX y tener 34 caracteres (HX + 32 hexadecimales).
                  </p>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" loading={save.isPending} disabled={!query.data || invalid.length > 0}>
          Guardar plantillas
        </Button>
      </DialogFooter>
    </form>
  )
}
