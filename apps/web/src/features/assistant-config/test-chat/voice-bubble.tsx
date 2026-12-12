import type { AssistantTestVoice } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { AlertTriangle, Mic } from 'lucide-react'

/**
 * La respuesta por voz en el chat de pruebas: reproductor, voz usada y transcripción. Lo que
 * iría en texto aparte (datos) se muestra debajo. Sin clave, dice cómo conectarla.
 */
export function VoiceBubble({ voice }: { voice: AssistantTestVoice }) {
  if (voice.status === 'spoken' && voice.audio) {
    return (
      <div
        className="grid max-w-full gap-2 rounded-2xl rounded-bl-md border border-primary/30 bg-primary/5 p-3"
        data-testid="voice-bubble"
      >
        <p className="flex items-center gap-1.5 font-medium text-primary text-xs">
          <Mic className="size-3.5" aria-hidden="true" />
          Nota de voz · {voice.voiceName}
        </p>
        {/* biome-ignore lint/a11y/useMediaCaption: la transcripción está debajo del audio */}
        <audio
          controls
          preload="metadata"
          src={voice.audio}
          className="h-10 w-full min-w-0 sm:w-72"
        >
          Tu navegador no puede reproducir el audio.
        </audio>
        {voice.transcript && (
          <p className="text-muted-foreground text-xs leading-relaxed">
            <span className="font-medium text-foreground">Dice: </span>
            {voice.transcript}
          </p>
        )}
        {voice.textRest && (
          <p className="whitespace-pre-wrap break-words rounded-lg bg-card px-2.5 py-1.5 text-xs">
            <span className="font-medium">Aparte, por texto: </span>
            {voice.textRest}
          </p>
        )}
      </div>
    )
  }
  const noKey = voice.status === 'no_key'
  return (
    <p
      role="status"
      className="flex max-w-full items-start gap-1.5 rounded-xl bg-muted px-3 py-2 text-muted-foreground text-xs"
    >
      {voice.status === 'error' || noKey ? (
        <AlertTriangle className="mt-px size-3.5 shrink-0 text-warning" aria-hidden="true" />
      ) : (
        <Mic className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      )}
      <span>
        {voice.message}{' '}
        {noKey && (
          <Link
            to="/conectores"
            search={{ tab: 'integrations' }}
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Abrir Integraciones
          </Link>
        )}
      </span>
    </p>
  )
}
