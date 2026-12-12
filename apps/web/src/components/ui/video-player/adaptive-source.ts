import type Hls from 'hls.js'
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'

/*
 * Fuente del video: HLS adaptativo (360–1080p) con el MP4 como respaldo.
 *  - Safari (iPhone/iPad/Mac) reproduce HLS de forma nativa: `src` = la playlist.
 *  - El resto usa `hls.js` (versión "light", ~120 KB gzip) que se descarga SOLO al pulsar
 *    reproducir: nunca pesa en la carga de la página. Arranca en la calidad más baja y sube
 *    sola según la red (ABR), sin pasar del tamaño del reproductor.
 *  - Sin HLS, sin Media Source Extensions o ante un error grave: el MP4 de siempre.
 */

export type SourceMode = 'mp4' | 'native' | 'hlsjs'

export const HLS_MIME = 'application/vnd.apple.mpegurl'

/** Modo inicial según lo que ofrece el servidor y el navegador. */
export function initialMode(
  hlsSrc: string | null | undefined,
  canPlayNative: (type: string) => boolean,
): SourceMode {
  if (!hlsSrc) return 'mp4'
  return canPlayNative(HLS_MIME) ? 'native' : 'hlsjs'
}

const nativeHls = (type: string) => {
  if (typeof document === 'undefined') return false
  try {
    return document.createElement('video').canPlayType(type) !== ''
  } catch {
    return false
  }
}

type HlsModule = typeof import('hls.js/light')
let hlsModule: Promise<HlsModule> | null = null
/** Una sola descarga de `hls.js` para todos los reproductores de la página. */
function loadHls(): Promise<HlsModule> {
  hlsModule ??= import('hls.js/light').catch((err: unknown) => {
    hlsModule = null
    throw err
  })
  return hlsModule
}

export function useAdaptiveSource({
  videoRef,
  src,
  hlsSrc,
}: {
  videoRef: RefObject<HTMLVideoElement | null>
  src: string
  hlsSrc?: string | null
}) {
  const [mode, setMode] = useState<SourceMode>(() => initialMode(hlsSrc, nativeHls))
  const hlsRef = useRef<Hls | null>(null)
  const pending = useRef<Promise<void> | null>(null)

  const destroy = useCallback(() => {
    hlsRef.current?.destroy()
    hlsRef.current = null
    pending.current = null
  }, [])

  /** Pasa al MP4 conservando el punto y si estaba reproduciendo. */
  const fallback = useCallback(() => {
    const v = videoRef.current
    const at = v?.currentTime ?? 0
    const wasPlaying = v ? !v.paused : false
    destroy()
    setMode('mp4')
    if (!v) return
    v.src = src
    if (at > 0) v.currentTime = at
    if (wasPlaying) void v.play().catch(() => {})
  }, [destroy, src, videoRef])

  // Otro video: vuelve a decidir el modo y libera hls.js.
  useEffect(() => {
    setMode(initialMode(hlsSrc, nativeHls))
    return destroy
  }, [hlsSrc, destroy])

  /** Deja el `<video>` listo para reproducir (carga hls.js la primera vez). */
  const ensure = useCallback(async (): Promise<void> => {
    if (mode !== 'hlsjs' || hlsRef.current || !hlsSrc) return
    pending.current ??= (async () => {
      const v = videoRef.current
      if (!v) return
      let Hls: HlsModule['default']
      try {
        Hls = (await loadHls()).default
      } catch {
        fallback()
        return
      }
      if (!Hls.isSupported()) {
        fallback()
        return
      }
      const hls = new Hls({
        // Primero la calidad más baja (arranque rápido en redes lentas); el ABR sube solo.
        startLevel: 0,
        capLevelToPlayerSize: true,
        // fMP4 no necesita transmuxing: sin worker (y sin `blob:` para scripts en la CSP).
        enableWorker: false,
        backBufferLength: 30,
      })
      let recovered = false
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
          recovered = true
          hls.recoverMediaError()
          return
        }
        fallback()
      })
      hls.loadSource(hlsSrc)
      hls.attachMedia(v)
      hlsRef.current = hls
    })()
    await pending.current
  }, [mode, hlsSrc, videoRef, fallback])

  /** Reintento tras un error: vuelve a empezar la fuente. */
  const reset = useCallback(() => {
    destroy()
    if (mode !== 'hlsjs') videoRef.current?.load()
  }, [destroy, mode, videoRef])

  /** Error del `<video>`: con HLS nativo se pasa al MP4 (true); con MP4 es un fallo real. */
  const onMediaError = useCallback((): boolean => {
    if (mode === 'mp4') return false
    fallback()
    return true
  }, [mode, fallback])

  /** ¿Se puede reproducir ya (sin cargar hls.js)? Mantiene `play()` dentro del gesto del usuario. */
  const isReady = useCallback(
    () => mode !== 'hlsjs' || !hlsSrc || hlsRef.current !== null,
    [mode, hlsSrc],
  )

  const videoSrc = mode === 'mp4' ? src : mode === 'native' ? (hlsSrc ?? src) : undefined
  return { mode, videoSrc, ensure, isReady, reset, onMediaError }
}
