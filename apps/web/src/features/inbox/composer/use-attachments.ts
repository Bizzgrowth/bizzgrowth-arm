import {
  type AttachmentKind,
  attachmentKindOf,
  INSTAGRAM_DOCUMENT_MIME,
  MESSAGING_CAPABILITIES,
  type MessagingProvider,
  providerAllows,
} from '@inmobiliaria/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { refreshNewestMessages } from '@/features/leads/messages-cache'
import { fileSize } from '../messages/format'
import { refreshInboxItem } from '../queries'
import { type AttachmentFields, UploadError, uploadAttachment } from './upload'

/*
 * Adjuntos pendientes del compositor: validación previa con los límites de la VÍA y de
 * Configuración › Bandeja (el servidor vuelve a validar), vista previa, pie de foto, progreso,
 * reintento automático de fallas de red (hasta 3, con espera creciente) y reintento manual.
 */

export type PendingStatus = 'ready' | 'uploading' | 'error'

export interface PendingAttachment {
  id: string
  file: File
  kind: Exclude<AttachmentKind, 'voice'>
  caption: string
  progress: number
  status: PendingStatus
  error: string | null
  /** Vista previa local (`blob:`) de fotos y videos. */
  preview: string | null
}

const MB = 1024 * 1024
const RETRY_DELAYS = [1000, 3000, 8000]

/** Motivo por el que el archivo no se puede enviar por esta vía (o null si se puede). */
export function attachmentProblem(
  file: File,
  provider: MessagingProvider | null,
  maxMb: number,
  channel: string,
): string | null {
  const kind = attachmentKindOf(file.type || 'application/octet-stream')
  const allowed = providerAllows(provider, kind)
  if (allowed !== true) return allowed
  if (
    channel === 'instagram' &&
    kind === 'document' &&
    !(INSTAGRAM_DOCUMENT_MIME as readonly string[]).includes(file.type)
  ) {
    return 'Instagram solo permite enviar documentos PDF.'
  }
  const providerMax = provider ? MESSAGING_CAPABILITIES[provider].maxBytes[kind] : 16 * MB
  const max = Math.min(providerMax, maxMb * MB)
  if (file.size > max)
    return `Pesa ${fileSize(file.size)}: el máximo para este canal es ${fileSize(max)}`
  if (file.size === 0) return 'El archivo está vacío'
  return null
}

export function useAttachments(opts: {
  conversationId: string
  provider: MessagingProvider | null
  channel: string
  maxMb: number
}) {
  const qc = useQueryClient()
  const [items, setItems] = useState<PendingAttachment[]>([])
  const aborts = useRef(new Map<string, AbortController>())
  const update = (id: string, patch: Partial<PendingAttachment>) =>
    setItems((list) => list.map((i) => (i.id === id ? { ...i, ...patch } : i)))

  useEffect(
    () => () => {
      for (const a of aborts.current.values()) a.abort()
    },
    [],
  )

  /** Agrega archivos; devuelve los rechazos (nombre → motivo) para avisar. */
  const add = useCallback(
    (files: Iterable<File>): string[] => {
      const rejected: string[] = []
      const accepted: PendingAttachment[] = []
      for (const file of files) {
        const problem = attachmentProblem(file, opts.provider, opts.maxMb, opts.channel)
        if (problem) {
          rejected.push(`${file.name}: ${problem}`)
          continue
        }
        const kind = attachmentKindOf(file.type || 'application/octet-stream')
        accepted.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          file,
          kind,
          caption: '',
          progress: 0,
          status: 'ready',
          error: null,
          preview:
            (kind === 'image' || kind === 'video') && typeof URL.createObjectURL === 'function'
              ? URL.createObjectURL(file)
              : null,
        })
      }
      if (accepted.length) setItems((list) => [...list, ...accepted].slice(0, 10))
      return rejected
    },
    [opts.provider, opts.maxMb, opts.channel],
  )

  const remove = (id: string) => {
    aborts.current.get(id)?.abort()
    setItems((list) => {
      const gone = list.find((i) => i.id === id)
      if (gone?.preview) URL.revokeObjectURL(gone.preview)
      return list.filter((i) => i.id !== id)
    })
  }

  const sendOne = async (
    item: PendingAttachment,
    extra: Partial<AttachmentFields>,
    attempt = 0,
  ) => {
    const ctrl = new AbortController()
    aborts.current.set(item.id, ctrl)
    update(item.id, { status: 'uploading', progress: 0, error: null })
    try {
      await uploadAttachment(
        opts.conversationId,
        { file: item.file, caption: item.caption, ...extra },
        (progress) => update(item.id, { progress }),
        ctrl.signal,
      )
      remove(item.id)
      void refreshNewestMessages(qc, opts.conversationId)
      void refreshInboxItem(qc, opts.conversationId)
    } catch (err) {
      const e = err instanceof UploadError ? err : new UploadError('No se pudo enviar', 0, 'ERROR')
      if (e.code === 'ABORTED') return
      const delay = RETRY_DELAYS[attempt]
      if (e.retryable && delay !== undefined) {
        update(item.id, { status: 'uploading', error: `Reintentando… (${attempt + 1}/3)` })
        await new Promise((r) => setTimeout(r, delay))
        return sendOne(item, extra, attempt + 1)
      }
      update(item.id, { status: 'error', error: e.message })
    } finally {
      aborts.current.delete(item.id)
    }
  }

  /** Envía todos (uno tras otro, como WhatsApp). La cita va en el primero. */
  const sendAll = async (replyToId: string | null) => {
    const queue = items.filter((i) => i.status !== 'uploading')
    for (const [i, item] of queue.entries()) {
      await sendOne(item, i === 0 && replyToId ? { replyToId } : {})
    }
  }

  return {
    items,
    add,
    remove,
    setCaption: (id: string, caption: string) => update(id, { caption }),
    retry: (id: string) => {
      const item = items.find((i) => i.id === id)
      if (item) void sendOne(item, {})
    },
    sendAll,
    busy: items.some((i) => i.status === 'uploading'),
  }
}
