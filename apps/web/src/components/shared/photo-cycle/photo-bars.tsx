import { useEffect, useRef } from 'react'
import { animate } from './animate'

/*
 * Rayitas finas tipo historias: una por foto, abajo de la foto, con el progreso de la
 * actual mientras pasan solas. Decorativas (`aria-hidden` en el contenedor del ciclo). Blancas
 * sobre un degradado oscuro: van SIEMPRE sobre una fotografía (no dependen del tema), igual que
 * las insignias de las tarjetas.
 */

function Fill({
  state,
  playing,
  step,
  duration,
}: {
  state: 'done' | 'current' | 'todo'
  playing: boolean
  step: number
  duration: number
}) {
  const ref = useRef<HTMLSpanElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `step` reinicia el progreso en cada avance
  useEffect(() => {
    const el = ref.current
    if (!el || state !== 'current' || !playing) return
    const anim = animate(el, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], {
      duration,
      easing: 'linear',
      fill: 'forwards',
    })
    return () => anim?.cancel()
  }, [state, playing, step, duration])
  const full = state === 'done' || (state === 'current' && !playing)
  return (
    <span
      ref={ref}
      data-bar={state}
      className="absolute inset-0 origin-left rounded-full bg-white"
      style={{ transform: full ? 'scaleX(1)' : 'scaleX(0)' }}
    />
  )
}

export function PhotoBars({
  count,
  active,
  visible,
  mounted,
  playing,
  step,
  duration,
}: {
  count: number
  active: number
  /** Opacidad (se desvanece al salir). */
  visible: boolean
  /** Rayitas pintadas (siguen durante el fundido de salida). */
  mounted: boolean
  playing: boolean
  step: number
  duration: number
}) {
  return (
    <div
      data-photo-bars=""
      className="absolute inset-x-0 bottom-0 z-[3] flex h-12 items-end bg-gradient-to-t from-black/35 to-transparent px-3 pb-2.5 transition-opacity duration-300 ease-out"
      style={{ opacity: visible ? 1 : 0 }}
    >
      {mounted && (
        <div className="flex w-full gap-1">
          {Array.from({ length: count }, (_, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: una rayita fija por posición de foto
              key={i}
              className="relative h-[2.5px] flex-1 overflow-hidden rounded-full bg-white/40"
            >
              <Fill
                state={i < active ? 'done' : i === active ? 'current' : 'todo'}
                playing={playing}
                step={step}
                duration={duration}
              />
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
