import { type RefObject, useCallback, useEffect, useState } from 'react'

/* Volumen y silencio del reproductor: se recuerdan entre videos y visitas (localStorage). */

const VOLUME_KEY = 'inmo-video-volume'

function readVolume(): { volume: number; muted: boolean } {
  try {
    const raw = localStorage.getItem(VOLUME_KEY)
    if (raw) {
      const v = JSON.parse(raw) as { volume?: unknown; muted?: unknown }
      if (typeof v.volume === 'number' && v.volume >= 0 && v.volume <= 1) {
        return { volume: v.volume, muted: v.muted === true }
      }
    }
  } catch {
    // Almacenamiento no disponible: valores por defecto.
  }
  return { volume: 1, muted: false }
}

export function usePlayerSound(videoRef: RefObject<HTMLVideoElement | null>) {
  const [{ volume, muted }, setSound] = useState(readVolume)

  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    v.volume = volume
    v.muted = muted
  }, [volume, muted, videoRef])

  useEffect(() => {
    try {
      localStorage.setItem(VOLUME_KEY, JSON.stringify({ volume, muted }))
    } catch {
      // Sin almacenamiento: no se recuerda el volumen.
    }
  }, [volume, muted])

  const setVolume = useCallback((next: number) => {
    const vol = Math.max(0, Math.min(1, next))
    setSound({ volume: vol, muted: vol === 0 })
  }, [])
  const toggleMute = useCallback(
    () =>
      setSound((s) =>
        s.muted || s.volume === 0
          ? { volume: s.volume || 0.6, muted: false }
          : { ...s, muted: true },
      ),
    [],
  )

  return { volume, muted, setVolume, toggleMute }
}
