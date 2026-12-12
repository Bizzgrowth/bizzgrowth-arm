import type { MessageMedia } from '@inmobiliaria/contracts'
import { Loader2, Mic } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { AiUnderstood } from './ai-understood'
import { playableAudioUrl } from './format'

/** Reproductor diferido (chunk propio): solo se descarga cuando hay un audio en pantalla. */
const AudioPlayer = lazy(() => import('./audio-player'))

/**
 * Audio o nota de voz con su transcripción debajo (plegada si es larga; solo equipo). * si es larga y la inmobiliaria lo encendió, antes va su resumen con los pendientes.
 */
export function VoiceMessage({ media, mine }: { media: MessageMedia; mine: boolean }) {
  if (media.expired) {
    // El archivo se borró por retención; la transcripción se conserva.
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
        <p className="flex items-center gap-2 text-xs opacity-70">
          <Mic className="size-4 shrink-0" aria-hidden="true" /> El audio ya no está disponible
        </p>
        <VoiceSummary media={media} mine={mine} />
        {media.transcript && (
          <AiUnderstood label="Transcripción" text={media.transcript} mine={mine} />
        )}
      </div>
    )
  }
  return (
    // Una columna que no crece más que la burbuja (el reproductor mide 18rem: en 390 px se salía).
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
      <Suspense
        fallback={
          <div className="flex h-12 w-[min(18rem,64vw)] items-center gap-2 text-xs opacity-70">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            <Mic className="size-4" aria-hidden="true" /> Audio
          </div>
        }
      >
        <AudioPlayer
          src={playableAudioUrl(media)}
          durationMs={media.durationMs}
          waveform={media.waveform}
          voice={media.voice}
          mine={mine}
        />
      </Suspense>
      <VoiceSummary media={media} mine={mine} />
      {media.transcript && (
        <AiUnderstood label="Transcripción" text={media.transcript} mine={mine} />
      )}
    </div>
  )
}

/** Resumen de una nota de voz LARGA del cliente (si la inmobiliaria lo encendió). */
function VoiceSummary({ media, mine }: { media: MessageMedia; mine: boolean }) {
  if (!media.aiSummary) return null
  return <AiUnderstood label="Resumen de la nota de voz" text={media.aiSummary} mine={mine} />
}
