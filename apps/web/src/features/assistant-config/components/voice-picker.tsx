import { VOICE_MAX_GROUP, type VoiceChoice } from '@inmobiliaria/contracts'
import { Pause, Play } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/utils'

const GENDER_LABEL = { female: 'Femenina', male: 'Masculina', unknown: 'Sin dato' } as const

/** Botón de escuchar la vista previa de una voz (un solo audio a la vez en la página). */
export function PreviewButton({ voice }: { voice: VoiceChoice }) {
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  useEffect(() => () => audio.current?.pause(), [])
  if (!voice.preview_url) return null
  const toggle = () => {
    if (!audio.current) {
      const a = new Audio(voice.preview_url ?? '')
      a.addEventListener('ended', () => setPlaying(false))
      a.addEventListener('pause', () => setPlaying(false))
      audio.current = a
    }
    const a = audio.current
    if (playing) {
      a.pause()
    } else {
      document.querySelectorAll('audio').forEach((el) => {
        el.pause()
      })
      void a.play().then(() => setPlaying(true))
    }
  }
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={`${playing ? 'Detener' : 'Escuchar'} la voz de ${voice.name}`}
      aria-pressed={playing}
      className="grid size-9 shrink-0 place-items-center rounded-full border bg-card text-primary transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
    >
      {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
    </button>
  )
}

/**
 * Lista de las voces de la cuenta de ElevenLabs para armar el GRUPO del Empleado IA: casilla,
 * nombre, acento, género y vista previa. Las elegidas que ya no están en la cuenta se muestran
 * igual (con aviso) para poder quitarlas.
 */
export function VoicePicker({
  available,
  selected,
  onChange,
  disabled,
}: {
  available: VoiceChoice[]
  selected: VoiceChoice[]
  onChange: (voices: VoiceChoice[]) => void
  disabled?: boolean
}) {
  const id = useId()
  const ids = new Set(selected.map((v) => v.voice_id))
  const missing = selected.filter((v) => !available.some((a) => a.voice_id === v.voice_id))
  const rows = [...available, ...missing]
  const toggle = (v: VoiceChoice, on: boolean) => {
    if (on) {
      if (selected.length >= VOICE_MAX_GROUP) return
      onChange([...selected, v])
    } else {
      onChange(selected.filter((x) => x.voice_id !== v.voice_id))
    }
  }
  return (
    <ul className="grid gap-2 sm:grid-cols-2" aria-label="Voces de tu cuenta">
      {rows.map((v) => {
        const on = ids.has(v.voice_id)
        const gone = missing.includes(v)
        return (
          <li
            key={v.voice_id}
            className={cn(
              'flex items-center gap-3 rounded-xl border bg-card p-3 transition-colors',
              on && 'border-primary/50 bg-primary/5',
            )}
          >
            <Checkbox
              id={`${id}-${v.voice_id}`}
              checked={on}
              disabled={disabled || (!on && selected.length >= VOICE_MAX_GROUP)}
              onCheckedChange={(c) => toggle(v, c === true)}
              aria-label={`Usar la voz de ${v.name}`}
            />
            <label
              htmlFor={`${id}-${v.voice_id}`}
              className="grid min-w-0 flex-1 cursor-pointer gap-0.5"
            >
              <span className="truncate font-medium text-sm">{v.name}</span>
              <span className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs">
                <span>{GENDER_LABEL[v.gender]}</span>
                {v.accent && <span aria-hidden="true">·</span>}
                {v.accent && <span className="truncate">{v.accent}</span>}
                {gone && <Badge variant="warning">Ya no está en tu cuenta</Badge>}
              </span>
            </label>
            <PreviewButton voice={v} />
          </li>
        )
      })}
    </ul>
  )
}
