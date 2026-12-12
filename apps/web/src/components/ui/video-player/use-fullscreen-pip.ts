import { type RefObject, useCallback, useEffect, useState } from 'react'

/* Pantalla completa (del reproductor, o del propio <video> en iPhone) e imagen en imagen. */

type FsDocument = Document & { webkitFullscreenElement?: Element | null }
type IosVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void }

const fullscreenElement = () =>
  document.fullscreenElement ?? (document as FsDocument).webkitFullscreenElement ?? null

export function useFullscreenPip(
  videoRef: RefObject<HTMLVideoElement | null>,
  rootRef: RefObject<HTMLDivElement | null>,
) {
  const [fullscreen, setFullscreen] = useState(false)
  const [pip, setPip] = useState(false)

  const pipSupported =
    typeof document !== 'undefined' &&
    'pictureInPictureEnabled' in document &&
    document.pictureInPictureEnabled

  // Imagen en imagen (React no expone estos eventos como props).
  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    const on = () => setPip(true)
    const off = () => setPip(false)
    v.addEventListener('enterpictureinpicture', on)
    v.addEventListener('leavepictureinpicture', off)
    return () => {
      v.removeEventListener('enterpictureinpicture', on)
      v.removeEventListener('leavepictureinpicture', off)
    }
  }, [videoRef])

  useEffect(() => {
    const onFs = () => setFullscreen(fullscreenElement() === rootRef.current)
    document.addEventListener('fullscreenchange', onFs)
    document.addEventListener('webkitfullscreenchange', onFs)
    return () => {
      document.removeEventListener('fullscreenchange', onFs)
      document.removeEventListener('webkitfullscreenchange', onFs)
    }
  }, [rootRef])

  const toggleFullscreen = useCallback(async () => {
    const root = rootRef.current
    const v = videoRef.current as IosVideo | null
    if (!root || !v) return
    try {
      if (fullscreenElement()) await document.exitFullscreen()
      else if (root.requestFullscreen) await root.requestFullscreen()
      else v.webkitEnterFullscreen?.()
    } catch {
      // iOS Safari (iPhone) solo permite pantalla completa del propio <video>.
      v.webkitEnterFullscreen?.()
    }
  }, [rootRef, videoRef])
  const togglePip = useCallback(async () => {
    const v = videoRef.current
    if (!v || !pipSupported) return
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture()
      else await v.requestPictureInPicture()
    } catch {
      // El navegador lo rechazó (p. ej. sin metadatos aún).
    }
  }, [pipSupported, videoRef])

  return { fullscreen, pip, pipSupported, toggleFullscreen, togglePip }
}
