import { type InboxItem, MESSAGING_CAPABILITIES, messagePreviewOf } from '@inmobiliaria/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { Mic, Paperclip, Pencil, Reply, Send, X } from 'lucide-react'
import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
} from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { SimpleTooltip } from '@/components/ui/tooltip'
import { refreshNewestMessages } from '@/features/leads/messages-cache'
import { useSendMessage } from '@/features/leads/mutations'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { useQuickReplies } from '../components/quick-reply-menu'
import { featureOf, useInboxSettings, useThreadActions } from '../messages/context'
import { useComposerState } from '../messages/thread-provider'
import { useMessageActions } from '../messages/use-message-actions'
import { useSendReopenTemplate } from '../mutations'
import { inboxKeys, refreshInboxItem } from '../queries'
import { ReplySuggestionCard, SuggestButton } from '../suggest/reply-suggestion'
import { useReplySuggestion } from '../suggest/use-reply-suggestion'
import { useTypingPing } from '../typing'
import { useComposerDraft } from '../use-composer-draft'
import { AttachmentTray } from './attachment-tray'
import { uploadAttachment } from './upload'
import { useAttachments } from './use-attachments'

const loadRecorder = () => import('./voice-recorder')
const VoiceRecorder = lazy(loadRecorder)

/*
 * Compositor de la Bandeja: texto, respuesta citada, edición, adjuntos (botón, arrastrar y
 * soltar, pegar) con pie de foto y progreso, y nota de voz (mantener para grabar, deslizar para
 * cancelar o bloquear; la grabadora se descarga al primer uso). Lo que la vía no permite queda
 * deshabilitado con su explicación.
 */
export function RichComposer({ item, reopen }: { item: InboxItem; reopen: boolean }) {
  // Borrador por chat (se conserva al cambiar de chat) y respuestas rápidas con «/».
  const [text, setText] = useComposerDraft(item.conversationId)
  const quick = useQuickReplies(text, item.lead.name, setText)
  const qc = useQueryClient()
  const ctx = useThreadActions()
  const state = useComposerState()
  const settings = useInboxSettings()
  const provider = ctx?.provider ?? null
  const send = useSendMessage(item.lead.id, item.conversationId)
  const template = useSendReopenTemplate(item.conversationId)
  const actions = useMessageActions(item.conversationId)
  // El cliente ve «escribiendo…» mientras el asesor escribe (si la vía y el ajuste lo permiten).
  const typing = useTypingPing(
    item.conversationId,
    item.lead.channel === 'whatsapp' && settings.share_typing && !ctx?.group,
  )
  const files = useAttachments({
    conversationId: item.conversationId,
    provider,
    channel: item.lead.channel,
    maxMb: settings.max_attachment_mb,
  })
  const [voice, setVoice] = useState<null | { x: number; y: number; at: number } | 'locked'>(null)
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const replyTo = state?.replyTo ?? null
  const editing = state?.editing ?? null
  // Respuesta sugerida por la IA (borrador; nunca se envía sola). No en grupos (sin cliente).
  const suggest = useReplySuggestion(item, !ctx?.group)
  const applySuggestion = (draft: string) => {
    // «Usar»: va al cuadro de texto (si ya escribía algo, debajo); el asesor la revisa y la envía.
    setText(text.trim() ? `${text.trimEnd()}\n\n${draft}` : draft)
    suggest.dismiss()
    area.current?.focus()
  }

  useEffect(() => {
    if (editing) {
      setText(editing.content)
      area.current?.focus()
    }
  }, [editing, setText])
  useEffect(() => {
    if (replyTo) area.current?.focus()
  }, [replyTo])

  // En un grupo, solo texto y citas (`featureOf` responde con la explicación).
  const anyMedia = (['image', 'video', 'audio', 'document'] as const).some(
    (k) => featureOf(ctx, k) === true,
  )
  const voiceAllowed = featureOf(ctx, 'voice')
  const refresh = () => {
    // Un grupo no es una fila de clientes: se refresca su lista.
    if (ctx?.group) {
      void qc.invalidateQueries({ queryKey: ['inbox', 'groups'] })
      return
    }
    void refreshInboxItem(qc, item.conversationId)
    void qc.invalidateQueries({ queryKey: inboxKeys.countsAll() })
  }

  const submit = () => {
    const content = text.trim()
    if (editing) {
      if (!content || content === editing.content) return state?.setEditing(null)
      actions.edit.mutate(
        { id: editing.id, content },
        {
          onSuccess: () => {
            setText('')
            state?.setEditing(null)
          },
        },
      )
      return
    }
    if (files.items.length) {
      void files.sendAll(replyTo?.id ?? null).then(refresh)
      state?.setReplyTo(null)
      if (!content) return
    }
    if (!content || send.isPending) return
    setText('')
    send.mutate(replyTo ? { content, replyToId: replyTo.id } : content, {
      onError: () => setText(content),
      onSettled: refresh,
    })
    state?.setReplyTo(null)
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (quick.onKeyDown(e)) return
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    } else if (e.key === 'Escape' && (editing || replyTo)) {
      e.preventDefault() // Esc ya se usó: no cierra el chat (esc-to-close.tsx)
      state?.setEditing(null)
      state?.setReplyTo(null)
      if (editing) setText('')
    }
  }
  const addFiles = (list: FileList | File[] | null) => {
    if (!list) return
    const rejected = files.add(Array.from(list))
    for (const r of rejected) toast.error(r)
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    if (anyMedia) addFiles(e.dataTransfer.files)
  }
  const onPaste = (e: ClipboardEvent) => {
    if (e.clipboardData.files.length && anyMedia) {
      e.preventDefault()
      addFiles(e.clipboardData.files)
    }
  }
  const sendVoice = (blob: Blob, durationMs: number) => {
    setVoice(null)
    const ext =
      blob.type.includes('mp4') || blob.type.includes('aac')
        ? 'm4a'
        : blob.type.includes('ogg')
          ? 'ogg'
          : 'webm'
    void uploadAttachment(
      item.conversationId,
      {
        file: blob,
        fileName: `nota-de-voz.${ext}`,
        voice: true,
        durationMs,
        replyToId: replyTo?.id ?? null,
      },
      () => {},
    )
      .then(() => {
        state?.setReplyTo(null)
        refresh()
        void refreshNewestMessages(qc, item.conversationId)
      })
      .catch((err: Error) => toast.error(err.message))
  }

  // Twilio no admite pie de foto en documentos.
  const captionAllowed = (f: { kind: string }) =>
    f.kind !== 'document' || !provider || MESSAGING_CAPABILITIES[provider].documentCaption
  const showMic = !text.trim() && files.items.length === 0 && !editing

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: zona para soltar archivos
    <div
      className={cn('grid gap-2', dragging && 'rounded-xl ring-2 ring-primary/50')}
      onDragOver={(e) => {
        if (!anyMedia) return
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      {reopen && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg bg-warning/12 px-3 py-2 text-sm">
          <span className="text-warning-foreground dark:text-warning">
            Fuera de 24 h: este será tu único mensaje hasta que el cliente responda.
          </span>
          <button
            type="button"
            className="font-medium text-primary hover:underline disabled:opacity-60"
            onClick={() => template.mutate()}
            disabled={template.isPending}
          >
            Usar el mensaje sugerido
          </button>
        </div>
      )}
      {quick.menu}
      <ReplySuggestionCard
        state={suggest.state}
        stale={suggest.stale}
        onUse={applySuggestion}
        onAnother={() => suggest.request('button', true)}
        onDismiss={suggest.dismiss}
      />
      {(replyTo || editing) && (
        <div className="flex items-center gap-2 rounded-lg border-l-4 border-primary bg-muted/70 px-3 py-1.5 text-sm">
          {editing ? (
            <Pencil className="size-4 shrink-0 text-primary" />
          ) : (
            <Reply className="size-4 shrink-0 text-primary" />
          )}
          <span className="grid min-w-0 flex-1">
            <span className="font-medium text-primary text-xs">
              {editing
                ? 'Editando mensaje'
                : `Respondiendo a ${replyTo?.role === 'user' ? 'el cliente' : 'el equipo'}`}
            </span>
            <span className="truncate text-muted-foreground text-xs">
              {messagePreviewOf((editing ?? replyTo) as NonNullable<typeof replyTo>)}
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              state?.setReplyTo(null)
              state?.setEditing(null)
              if (editing) setText('')
            }}
            aria-label="Cancelar"
            className="grid size-7 place-items-center rounded-full hover:bg-accent"
          >
            <X className="size-4" />
          </button>
        </div>
      )}
      <AttachmentTray
        items={files.items}
        onCaption={files.setCaption}
        onRemove={files.remove}
        onRetry={files.retry}
        captionAllowed={captionAllowed}
      />
      {voice ? (
        <Suspense fallback={<div className="h-12 animate-pulse rounded-full bg-muted" />}>
          <VoiceRecorder
            maxSeconds={settings.max_recording_minutes * 60}
            hold={voice === 'locked' ? null : voice}
            onSend={sendVoice}
            onClose={() => setVoice(null)}
          />
        </Suspense>
      ) : (
        <div className="flex items-end gap-1.5">
          <input
            ref={input}
            type="file"
            multiple
            hidden
            aria-label="Elegir archivos para enviar"
            tabIndex={-1}
            onChange={(e) => {
              addFiles(e.target.files)
              e.target.value = ''
            }}
          />
          <SimpleTooltip
            label={
              anyMedia ? 'Adjuntar foto, video, audio o documento' : 'Esta vía no permite adjuntos'
            }
          >
            <span>
              <Button
                variant="ghost"
                size="icon"
                className="size-10 shrink-0 rounded-xl"
                onClick={() => input.current?.click()}
                disabled={!anyMedia || !!editing}
                aria-label="Adjuntar archivo"
              >
                <Paperclip />
              </Button>
            </span>
          </SimpleTooltip>
          {!ctx?.group && !editing && (
            <span className={cn('flex', text.trim() && 'max-sm:hidden')}>
              <SuggestButton
                busy={suggest.state.status === 'loading'}
                disabled={!suggest.canSuggest}
                onClick={() => suggest.request('button')}
              />
            </span>
          )}
          <Textarea
            ref={area}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              if (e.target.value && !editing) typing()
            }}
            onKeyDown={onKey}
            onPaste={onPaste}
            rows={1}
            maxLength={4096}
            placeholder={
              editing
                ? 'Edita el mensaje…'
                : reopen
                  ? 'Escribe tu mensaje para retomar…'
                  : 'Escribe una respuesta…'
            }
            aria-label="Respuesta"
            className="max-h-40 min-h-10 resize-none rounded-xl"
          />
          {showMic ? (
            <SimpleTooltip
              label={
                voiceAllowed === true ? 'Mantén para grabar · toca para manos libres' : voiceAllowed
              }
            >
              <span>
                <Button
                  size="icon"
                  className="size-10 shrink-0 touch-none rounded-xl"
                  disabled={voiceAllowed !== true}
                  aria-label="Grabar nota de voz"
                  onPointerEnter={() => void loadRecorder()}
                  onFocus={() => void loadRecorder()}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return
                    e.preventDefault()
                    setVoice({ x: e.clientX, y: e.clientY, at: Date.now() })
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setVoice('locked')
                    }
                  }}
                >
                  <Mic />
                </Button>
              </span>
            </SimpleTooltip>
          ) : (
            <Button
              size="icon"
              className="size-10 shrink-0 rounded-xl"
              onClick={submit}
              disabled={(!text.trim() && files.items.length === 0) || send.isPending || files.busy}
              aria-label={editing ? 'Guardar cambios' : 'Enviar mensaje'}
            >
              <Send />
            </Button>
          )}
        </div>
      )}
      <p className="text-muted-foreground text-[0.6875rem] max-sm:hidden">
        Enter envía · Mayús+Enter salto de línea · «/» respuestas rápidas · arrastra o pega archivos
        · responder pausa el Empleado IA
      </p>
      <p className="sr-only" aria-live="polite">
        {send.isPending || files.busy ? 'Enviando' : ''}
      </p>
    </div>
  )
}
