import {
  detectPropertyMedia,
  type MediaKind,
  PROPERTY_MAX_IMAGES,
  PROPERTY_MAX_VIDEOS,
  type PropertyMedia,
  propertyMediaMaxBytes,
  sniffImageMime,
} from '@inmobiliaria/contracts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatBytes } from '@/components/shared/formatters'
import { isApiError } from '@/lib/api-client'
import { useMediaStatus } from './queries'
import { discardMedia, retryProcessing, startUpload, type UploadHandle } from './upload'

/*
 * Estado de las subidas del gestor de multimedia: cola (3 simultáneas), progreso con velocidad
 * y tiempo restante, pausa/continuar, cancelar, reintento (automático al volver la red) y
 * seguimiento del procesamiento en el servidor. Las fotos se agregan a la propiedad cuando ya
 * están optimizadas (para no guardar una URL que aún no existe); los videos, apenas se
 * registran (se muestran "procesando" hasta que estén listos).
 */

export type UploadState =
  | 'queued'
  | 'uploading'
  | 'paused'
  | 'retrying'
  | 'finishing'
  | 'processing'
  | 'error'

export interface UploadItem {
  id: string
  file: File
  kind: MediaKind
  mime: string
  /** Vista previa local (object URL) si el navegador puede mostrarla. */
  preview: string | null
  sent: number
  total: number
  /** Bytes por segundo (promedio móvil). */
  speed: number
  state: UploadState
  error?: string
  attempt?: number
  /** Id del registro creado (fotos en procesamiento). */
  mediaId?: string
  /** El error fue de red: se reintenta solo al volver la conexión. */
  offline?: boolean
}

const CONCURRENCY = 3
/** Formatos que el navegador puede previsualizar (HEIC/MKV/AVI casi nunca). */
const PREVIEWABLE = /^(image\/(jpeg|png|webp|avif|gif)|video\/(mp4|webm|quicktime))$/

const ACTIVE: UploadState[] = ['queued', 'uploading', 'paused', 'retrying', 'finishing']

export interface MediaUploadsOptions {
  images: string[]
  videos: string[]
  onImagesChange: (urls: string[]) => void
  onVideosChange: (urls: string[]) => void
  initialMedia?: PropertyMedia[]
}

export function useMediaUploads(opts: MediaUploadsOptions) {
  const [items, setItems] = useState<UploadItem[]>([])
  const [meta, setMeta] = useState<Map<string, PropertyMedia>>(
    () => new Map((opts.initialMedia ?? []).map((m) => [m.url, m])),
  )
  const [rejections, setRejections] = useState<string[]>([])
  const [announcement, setAnnouncement] = useState('')
  const handles = useRef(new Map<string, UploadHandle>())
  const samples = useRef(new Map<string, { at: number; sent: number }>())
  /** Registros creados en esta sesión (se descartan en el servidor si se quitan). */
  const sessionIds = useRef(new Set<string>())
  const latest = useRef(opts)
  latest.current = opts
  /**
   * Arreglos vigentes: se actualizan al instante al agregar (dos subidas que terminan en el
   * mismo instante no deben pisarse antes de que el formulario vuelva a pintar).
   */
  const lists = useRef({ images: opts.images, videos: opts.videos })
  lists.current = { images: opts.images, videos: opts.videos }
  const append = useCallback((kind: MediaKind, urls: string[]) => {
    const current = lists.current[kind === 'video' ? 'videos' : 'images']
    const next = [...current, ...urls.filter((u) => !current.includes(u))]
    if (kind === 'video') {
      lists.current = { ...lists.current, videos: next }
      latest.current.onVideosChange(next)
    } else {
      lists.current = { ...lists.current, images: next }
      latest.current.onImagesChange(next)
    }
  }, [])
  const itemsRef = useRef(items)
  itemsRef.current = items

  const patch = useCallback((id: string, p: Partial<UploadItem>) => {
    setItems((list) => list.map((it) => (it.id === id ? { ...it, ...p } : it)))
  }, [])
  const drop = useCallback((id: string) => {
    handles.current.delete(id)
    samples.current.delete(id)
    setItems((list) => {
      const it = list.find((x) => x.id === id)
      if (it?.preview) URL.revokeObjectURL(it.preview)
      return list.filter((x) => x.id !== id)
    })
  }, [])

  const remember = useCallback((m: PropertyMedia) => {
    setMeta((prev) => new Map(prev).set(m.url, m))
  }, [])

  // ------------------------------------------------------------------ cola
  const begin = useCallback(
    async (item: UploadItem) => {
      patch(item.id, { state: 'uploading', error: undefined, offline: false })
      samples.current.set(item.id, { at: performance.now(), sent: 0 })
      try {
        const handle = await startUpload(
          item.file,
          { kind: item.kind, mime: item.mime },
          {
            onProgress: ({ sent, total }) => {
              const now = performance.now()
              const prev = samples.current.get(item.id)
              let speedPatch: Partial<UploadItem> = {}
              if (prev && now - prev.at >= 500) {
                const instant = ((sent - prev.sent) / (now - prev.at)) * 1000
                samples.current.set(item.id, { at: now, sent })
                speedPatch = { speed: instant }
              }
              setItems((list) =>
                list.map((it) =>
                  it.id === item.id
                    ? {
                        ...it,
                        sent,
                        total,
                        state: sent >= total ? 'finishing' : 'uploading',
                        attempt: undefined,
                        speed:
                          speedPatch.speed === undefined
                            ? it.speed
                            : it.speed
                              ? it.speed * 0.7 + speedPatch.speed * 0.3
                              : speedPatch.speed,
                      }
                    : it,
                ),
              )
            },
            onRetry: (attempt) => patch(item.id, { state: 'retrying', attempt }),
            onSuccess: (media) => {
              handles.current.delete(item.id)
              sessionIds.current.add(media.id)
              remember(media)
              if (media.kind === 'video') {
                append('video', [media.url])
                drop(item.id)
                setAnnouncement(`Video ${item.file.name} subido; se está procesando.`)
              } else {
                patch(item.id, { state: 'processing', mediaId: media.id })
              }
            },
            onError: (err) => {
              handles.current.delete(item.id)
              patch(item.id, {
                state: 'error',
                error: err.message,
                offline: err.status === 0,
                attempt: undefined,
              })
              setAnnouncement(`Error al subir ${item.file.name}: ${err.message}`)
            },
          },
        )
        handles.current.set(item.id, handle)
      } catch (e) {
        patch(item.id, {
          state: 'error',
          error: isApiError(e) ? e.message : 'No se pudo iniciar la subida',
        })
      }
    },
    [patch, drop, remember, append],
  )

  // Inicia las que esperan en cola sin pasar de CONCURRENCY simultáneas.
  useEffect(() => {
    const running = items.filter((i) => ['uploading', 'retrying', 'finishing'].includes(i.state))
    const free = CONCURRENCY - running.length
    if (free <= 0) return
    for (const item of items.filter((i) => i.state === 'queued').slice(0, free)) void begin(item)
  }, [items, begin])

  // Sin red: al volver la conexión se reanudan solas.
  useEffect(() => {
    const onOnline = () =>
      setItems((list) =>
        list.map((it) => (it.state === 'error' && it.offline ? { ...it, state: 'queued' } : it)),
      )
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [])

  // ------------------------------------------------------------------ procesamiento
  const watching = useMemo(() => {
    const ids = new Set<string>()
    for (const m of meta.values()) if (m.status === 'processing') ids.add(m.id)
    for (const it of items) if (it.state === 'processing' && it.mediaId) ids.add(it.mediaId)
    return [...ids]
  }, [meta, items])
  const status = useMediaStatus(watching)

  useEffect(() => {
    const data = status.data
    if (!data?.length) return
    setMeta((prev) => {
      const next = new Map(prev)
      for (const m of data) next.set(m.url, m)
      return next
    })
    // Fotos listas → a la propiedad; con error → el ítem muestra el motivo. Se decide con la
    // lista vigente (no dentro de un actualizador de estado, que React puede diferir).
    const byId = new Map(data.filter((m) => m.kind === 'image').map((m) => [m.id, m]))
    const done = new Map<string, string>()
    const failed = new Map<string, string>()
    for (const it of itemsRef.current) {
      const m = it.state === 'processing' && it.mediaId ? byId.get(it.mediaId) : undefined
      if (m?.status === 'ready') done.set(it.id, m.url)
      else if (m?.status === 'failed') failed.set(it.id, m.error ?? 'No se pudo procesar')
    }
    if (done.size === 0 && failed.size === 0) return
    setItems((list) =>
      list.flatMap((it) => {
        if (done.has(it.id)) {
          if (it.preview) URL.revokeObjectURL(it.preview)
          return []
        }
        const error = failed.get(it.id)
        return error ? [{ ...it, state: 'error' as const, error }] : [it]
      }),
    )
    if (done.size) {
      const urls = [...done.values()]
      append('image', urls)
      setAnnouncement(urls.length === 1 ? 'Foto lista.' : `${urls.length} fotos listas.`)
    }
  }, [status.data, append])

  // Evita cerrar la pestaña con subidas en curso (se podrían reanudar, pero se avisa).
  const busy = items.some((i) => ACTIVE.includes(i.state) || i.state === 'processing')
  useEffect(() => {
    if (!items.some((i) => ACTIVE.includes(i.state))) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [items])

  // Libera vistas previas y detiene subidas al desmontar.
  useEffect(
    () => () => {
      for (const it of itemsRef.current) if (it.preview) URL.revokeObjectURL(it.preview)
      for (const h of handles.current.values()) h.pause()
    },
    [],
  )

  // ------------------------------------------------------------------ acciones
  /** Encola los archivos ya clasificados (límites de tamaño y cantidad por tipo). */
  const admit = useCallback((files: { file: File; kind: MediaKind; mime: string }[]) => {
    const o = latest.current
    const queued = itemsRef.current
    const errors: string[] = []
    const count = {
      image: o.images.length + queued.filter((i) => i.kind === 'image').length,
      video: o.videos.length + queued.filter((i) => i.kind === 'video').length,
    }
    const accepted: UploadItem[] = []
    for (const { file, kind, mime } of files) {
      const max = propertyMediaMaxBytes(kind)
      const noun = kind === 'video' ? 'videos' : 'fotos'
      const limit = kind === 'video' ? PROPERTY_MAX_VIDEOS : PROPERTY_MAX_IMAGES
      if (file.size === 0) errors.push(`${file.name}: el archivo está vacío`)
      else if (file.size > max) errors.push(`${file.name}: supera ${formatBytes(max)}`)
      else if (count[kind] >= limit) errors.push(`${file.name}: máximo ${limit} ${noun}`)
      else {
        count[kind] += 1
        accepted.push({
          id: crypto.randomUUID(),
          file,
          kind,
          mime,
          preview: PREVIEWABLE.test(mime) ? URL.createObjectURL(file) : null,
          sent: 0,
          total: file.size,
          speed: 0,
          state: 'queued',
        })
      }
    }
    if (accepted.length) {
      itemsRef.current = [...itemsRef.current, ...accepted]
      setItems((list) => [...list, ...accepted])
      setAnnouncement(
        `${accepted.length} ${accepted.length === 1 ? 'archivo en cola' : 'archivos en cola'}.`,
      )
    }
    return errors
  }, [])

  const addFiles = useCallback(
    (files: FileList | File[]) => {
      const known: { file: File; kind: MediaKind; mime: string }[] = []
      const unknown: File[] = []
      for (const file of [...files]) {
        const detected = detectPropertyMedia(file.name, file.type)
        if (detected) known.push({ file, ...detected })
        else unknown.push(file)
      }
      setRejections(admit(known))
      if (!unknown.length) return
      // Sin extensión ni tipo conocidos: decide la FIRMA de los primeros bytes. El
      // servidor la vuelve a verificar al registrar.
      void Promise.all(
        unknown.map(async (file) => {
          const head = new Uint8Array(await file.slice(0, 512).arrayBuffer())
          const mime = sniffImageMime(head)
          return { file, mime }
        }),
      ).then((sniffed) => {
        const photos = sniffed.flatMap(({ file, mime }) =>
          mime ? [{ file, kind: 'image' as const, mime }] : [],
        )
        const refused = sniffed
          .filter((x) => !x.mime)
          .map(({ file }) => `${file.name}: formato no admitido`)
        const errors = [...refused, ...admit(photos)]
        if (errors.length) setRejections((prev) => [...prev, ...errors])
      })
    },
    [admit],
  )

  const pause = (id: string) => {
    handles.current.get(id)?.pause()
    patch(id, { state: 'paused' })
  }
  const resume = (id: string) => {
    const h = handles.current.get(id)
    if (h) {
      h.resume()
      patch(id, { state: 'uploading' })
    } else patch(id, { state: 'queued' })
  }
  const cancel = (id: string) => {
    const it = items.find((x) => x.id === id)
    void handles.current.get(id)?.cancel()
    if (it?.mediaId) void discardMedia(it.mediaId)
    drop(id)
  }
  const retry = (id: string) => {
    const it = items.find((x) => x.id === id)
    if (it?.mediaId) {
      void retryProcessing(it.mediaId)
        .then((m) => {
          remember(m)
          patch(id, { state: 'processing', error: undefined })
        })
        .catch((e: unknown) =>
          patch(id, { error: isApiError(e) ? e.message : 'No se pudo reintentar' }),
        )
      return
    }
    patch(id, { state: 'queued', error: undefined, sent: 0 })
  }
  /** Reintenta el procesamiento de un archivo ya en la propiedad (video con error). */
  const retryMedia = async (m: PropertyMedia) => {
    try {
      remember(await retryProcessing(m.id))
    } catch (e) {
      setAnnouncement(isApiError(e) ? e.message : 'No se pudo reintentar')
    }
  }
  /** Al quitar de la propiedad un archivo subido en esta sesión, se descarta en el servidor. */
  const released = (url: string) => {
    const m = meta.get(url)
    if (m && sessionIds.current.has(m.id)) void discardMedia(m.id)
  }

  return {
    items,
    meta,
    rejections,
    announcement,
    busy,
    addFiles,
    pause,
    resume,
    cancel,
    retry,
    retryMedia,
    released,
    clearRejections: () => setRejections([]),
  }
}
