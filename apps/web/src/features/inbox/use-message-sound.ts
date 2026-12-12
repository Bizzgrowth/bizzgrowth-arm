import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'

/*
 * Sonido de mensajes nuevos de clientes (SOLO sonido, sin la ventana del
 * sistema, que sonaba doble y al usuario no le gusta: en todo el panel). Activable POR
 * USUARIO en este navegador (`localStorage` con try/catch); encendido por defecto. Un tono corto
 * generado con Web Audio (sin archivos: nada que licenciar).
 *  - La preferencia es una sola para todas las instancias: el altavoz de la Bandeja y el del menú
 *    de la cuenta cambian juntos.
 *  - Antispam: suena como mucho una vez cada `QUIET_MS`; una ráfaga de mensajes = un solo tono.
 *  - Los navegadores solo dejan sonar audio tras un gesto: se desbloquea con el primer clic o
 *    tecla en la página (si no, al recargar el tono quedaba «suspendido» y nunca sonaba). Mientras
 *    tanto `locked` = true y el altavoz de la Bandeja lo avisa.
 * Apagado no ahorra conexiones (la lista en vivo usa la misma), solo el tono.
 */

const keyFor = (userId: string | undefined) => `inmo-inbox-sound:${userId ?? 'anon'}`
/** Silencio mínimo entre dos tonos (una ráfaga de mensajes suena una sola vez). */
export const QUIET_MS = 3000

/** Sin almacenamiento (modo privado estricto): la elección vale solo para esta visita. */
const memory = new Map<string, boolean>()
const prefListeners = new Set<() => void>()

function readPref(userId: string | undefined): boolean {
  try {
    return window.localStorage.getItem(keyFor(userId)) !== '0'
  } catch {
    return memory.get(keyFor(userId)) ?? true
  }
}

function writePref(userId: string | undefined, on: boolean) {
  memory.set(keyFor(userId), on)
  try {
    window.localStorage.setItem(keyFor(userId), on ? '1' : '0')
  } catch {
    // Sin almacenamiento: queda en memoria.
  }
  for (const fn of prefListeners) fn()
}

const subscribePref = (fn: () => void) => {
  prefListeners.add(fn)
  return () => void prefListeners.delete(fn)
}

let audio: AudioContext | null = null

function audioContext(): AudioContext | null {
  const Ctx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return null
  audio ??= new Ctx()
  return audio
}

/** Desbloquea el audio con el primer clic o tecla en la página. Devuelve cómo quitarlo. */
export function unlockAudioOnFirstGesture(): () => void {
  const remove = () => {
    window.removeEventListener('pointerdown', unlock)
    window.removeEventListener('keydown', unlock)
  }
  function unlock() {
    try {
      void audioContext()?.resume()
    } catch {
      // cosmético
    }
    remove()
  }
  window.addEventListener('pointerdown', unlock)
  window.addEventListener('keydown', unlock)
  return remove
}

/** Dos notas suaves (≈ 0,25 s). Si el navegador bloquea el audio, no pasa nada. */
export function playChime() {
  try {
    const ctx = audioContext()
    if (!ctx) return
    if (ctx.state === 'suspended') void ctx.resume()
    const now = ctx.currentTime
    for (const [i, freq] of [880, 1320].entries()) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      const t = now + i * 0.12
      gain.gain.setValueAtTime(0.0001, t)
      gain.gain.exponentialRampToValueAtTime(0.12, t + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18)
      osc.connect(gain).connect(ctx.destination)
      osc.start(t)
      osc.stop(t + 0.2)
    }
  } catch {
    // cosmético
  }
}

export function useMessageSound(userId: string | undefined) {
  const read = useCallback(() => readPref(userId), [userId])
  const enabled = useSyncExternalStore(subscribePref, read, read)
  /** El navegador aún no deja sonar (falta un clic o tecla en la página tras recargar). */
  const [locked, setLocked] = useState(false)
  const lastAt = useRef(0)

  useEffect(() => {
    if (!enabled) return
    let ctx: AudioContext | null = null
    try {
      ctx = audioContext()
    } catch {
      ctx = null
    }
    if (!ctx) return
    const update = () => setLocked(ctx?.state !== 'running')
    update()
    ctx.addEventListener('statechange', update)
    return () => ctx?.removeEventListener('statechange', update)
  }, [enabled])

  useEffect(() => (enabled ? unlockAudioOnFirstGesture() : undefined), [enabled])

  const toggle = useCallback(() => {
    const on = !enabled
    writePref(userId, on)
    if (on) playChime() // el clic desbloquea el audio y sirve de muestra
  }, [enabled, userId])

  /**
   * Mensaje nuevo de un cliente: un tono, salvo que haya sonado hace menos de `QUIET_MS`. Solo lo
   * llama el aviso global del panel (`InboxAlerts`), así nunca suena doble.
   */
  const notify = useCallback(() => {
    if (!enabled) return
    const now = Date.now()
    if (now - lastAt.current < QUIET_MS) return
    lastAt.current = now
    playChime()
  }, [enabled])

  return { enabled, locked, toggle, notify }
}
