import {
  type NewChatCheck,
  newChatCheckResultSchema,
  newChatResultSchema,
} from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { EntityPicker } from '@/components/shared/entity-picker'
import { PhoneInput } from '@/components/shared/phone-input'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { useDebouncedValue } from '@/components/shared/use-debounced-value'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { leadListQuery } from '@/features/leads/queries'
import { api } from '@/lib/api-client'
import { inboxKeys, upsertCachedItem } from '../queries'
import { NewChatStatusNote } from './new-chat-status'
import type { PendingChatDraft } from './pending-chat'

/*
 * "Nuevo chat" (como WhatsApp): escribir un número (CO por defecto) o elegir un lead, elegir
 * la línea si hay varias y COMPROBAR en el proveedor que tiene WhatsApp antes de nada. Nada se
 * crea al abrir ni al comprobar: el chat (con el asistente APAGADO) nace al enviar: la persona
 * queda como contacto y se registra como lead cuando responda.
 * Por QR se escribe el primer mensaje; por la API de Meta sale la plantilla aprobada. Solo para
 * quien responde chats (la API lo exige igual). Instagram y Messenger no permiten escribir
 * primero: este diálogo es solo de WhatsApp.
 */

const AUTH_TEXT =
  'Confirmo que la inmobiliaria tiene la autorización de esta persona para contactarla y tratar sus datos (Ley 1581).'

export function NewChatDialog({
  open,
  onOpenChange,
  onOpened,
  onOpenPending,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Abre el chat (nuevo o el que ya existía). */
  onOpened: (conversationId: string) => void
  /** Sin mensaje: abre un chat PROVISIONAL (nada se registra hasta enviar el primero). */
  onOpenPending: (draft: PendingChatDraft) => void
}) {
  const ids = useId()
  const qc = useQueryClient()
  const [phone, setPhone] = useState('')
  const [numberId, setNumberId] = useState<string | undefined>()
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [auth, setAuth] = useState(false)
  const [leadSearch, setLeadSearch] = useState('')
  const debouncedPhone = useDebouncedValue(phone.trim(), 450)
  const leadQ = useDebouncedValue(leadSearch.trim())
  const leads = useQuery({
    ...leadListQuery({ q: leadQ || undefined, channel: 'whatsapp' }),
    enabled: open && leadQ.length >= 2,
  })
  const digits = debouncedPhone.replace(/\D/g, '')
  const check = useQuery({
    queryKey: [...inboxKeys.all, 'new-chat-check', debouncedPhone, numberId ?? 'default'],
    queryFn: ({ signal }) =>
      api.post(
        '/v1/inbox/new-chat/check',
        { phone: debouncedPhone, numberId },
        { schema: newChatCheckResultSchema, signal },
      ),
    enabled: open && digits.length >= 8,
    retry: false,
    staleTime: 30_000,
  })
  const c: NewChatCheck | undefined = digits.length >= 8 ? check.data : undefined
  const send = useMutation({
    mutationFn: () =>
      api.post(
        '/v1/inbox/new-chat',
        {
          phone: c?.phone ?? debouncedPhone,
          numberId: c?.line?.numberId,
          text: c?.requiresTemplate ? undefined : text.trim(),
          name: name.trim() || undefined,
          dataAuthorization: true,
        },
        { schema: newChatResultSchema },
      ),
    meta: { successMessage: 'Mensaje enviado: el chat queda con el Empleado IA apagado' },
    onSuccess: (res) => {
      if (!upsertCachedItem(qc, res.item))
        void qc.invalidateQueries({ queryKey: inboxKeys.lists() })
      void qc.invalidateQueries({ queryKey: inboxKeys.countsAll() })
      close()
      onOpened(res.conversationId)
    },
  })
  const close = () => {
    onOpenChange(false)
    setPhone('')
    setName('')
    setText('')
    setAuth(false)
    setLeadSearch('')
  }
  const ready = !!c && auth && (c.status === 'ready' || c.status === 'unverifiable')
  const canSend = ready && (c?.requiresTemplate || text.trim().length > 0) && !send.isPending
  // Como WhatsApp: el mensaje es opcional; sin mensaje se abre el chat y se escribe después.
  const openEmpty = ready && !c?.requiresTemplate && text.trim().length === 0
  const openPending = () => {
    if (!c) return
    const draft: PendingChatDraft = {
      phone: c.phone ?? debouncedPhone,
      numberId: c.line?.numberId,
      name: name.trim() || undefined,
      profileName: c.profileName ?? null,
    }
    close()
    onOpenPending(draft)
  }
  const checking = digits.length >= 8 && (check.isFetching || debouncedPhone !== phone.trim())

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : close())}
      title="Nuevo chat de WhatsApp"
      description="Escribe a un número al que no le has escrito. Comprobamos antes que tenga WhatsApp."
      className="sm:max-w-lg"
      footer={
        <>
          <Button variant="outline" onClick={close}>
            Cancelar
          </Button>
          {c?.status === 'existing' && c.existing?.conversationId ? (
            <Button
              onClick={() => {
                const id = c.existing?.conversationId
                close()
                if (id) onOpened(id)
              }}
            >
              Abrir ese chat
            </Button>
          ) : (
            <Button
              disabled={!(canSend || openEmpty)}
              onClick={() => (openEmpty ? openPending() : send.mutate())}
            >
              {send.isPending
                ? 'Enviando…'
                : c?.requiresTemplate
                  ? 'Enviar plantilla'
                  : openEmpty
                    ? 'Abrir chat'
                    : 'Enviar mensaje'}
            </Button>
          )}
        </>
      }
    >
      <div className="grid gap-4" data-new-chat>
        <div className="grid gap-1.5">
          <Label htmlFor={`${ids}-phone`}>Número de WhatsApp</Label>
          <PhoneInput
            id={`${ids}-phone`}
            value={phone}
            onChange={setPhone}
            placeholder="300 123 4567"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${ids}-lead`}>O elige un lead</Label>
          <EntityPicker
            id={`${ids}-lead`}
            title="Elegir un lead"
            value={null}
            options={(leads.data?.items ?? [])
              .filter((l) => l.phone)
              .map((l) => ({
                value: l.phone ?? '',
                label: l.name ?? l.phone ?? '',
                description: l.phone,
              }))}
            onChange={(v) => v && setPhone(v)}
            search={leadSearch}
            onSearchChange={setLeadSearch}
            loading={leads.isFetching}
            placeholder="Buscar por nombre o teléfono"
            searchPlaceholder="Nombre o teléfono…"
            emptyText={leadQ.length < 2 ? 'Escribe al menos 2 letras' : 'Sin resultados'}
          />
        </div>
        {(c?.lines.length ?? 0) > 1 && (
          <div className="grid gap-1.5">
            <Label htmlFor={`${ids}-line`}>Línea por la que escribes</Label>
            <Select value={c?.line?.numberId} onValueChange={setNumberId}>
              <SelectTrigger id={`${ids}-line`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {c?.lines.map((l) => (
                  <SelectItem key={l.numberId} value={l.numberId}>
                    {l.name}
                    {l.phoneE164 ? ` · ${l.phoneE164}` : ''}
                    {l.provider === 'evolution' ? ' (QR)' : ' (API de Meta)'}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <NewChatStatusNote check={c} checking={checking} error={check.isError} />
        {c && (c.status === 'ready' || c.status === 'unverifiable') && (
          <>
            <div className="grid gap-1.5">
              <Label htmlFor={`${ids}-name`}>Nombre del cliente (opcional)</Label>
              <Input
                id={`${ids}-name`}
                value={name}
                maxLength={120}
                onChange={(e) => setName(e.target.value)}
                placeholder={c.profileName ?? 'Como aparecerá en el CRM'}
              />
            </div>
            {c.requiresTemplate ? (
              <div className="grid gap-1 rounded-lg border bg-muted/40 p-3 text-sm">
                <span className="font-medium">Se enviará la plantilla aprobada:</span>
                <span className="text-muted-foreground">{c.templatePreview}</span>
              </div>
            ) : (
              <div className="grid gap-1.5">
                <Label htmlFor={`${ids}-text`}>Primer mensaje (opcional)</Label>
                <Textarea
                  id={`${ids}-text`}
                  value={text}
                  rows={3}
                  maxLength={4096}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Hola, te escribe… de la inmobiliaria"
                />
              </div>
            )}
            <label htmlFor={`${ids}-auth`} className="flex items-start gap-2.5 text-sm">
              <Checkbox
                id={`${ids}-auth`}
                checked={auth}
                onCheckedChange={(v) => setAuth(v === true)}
                className="mt-0.5"
              />
              <span className="text-muted-foreground">{AUTH_TEXT}</span>
            </label>
          </>
        )}
      </div>
    </ResponsiveDialog>
  )
}

export default NewChatDialog
