import type { CopilotVoiceSecret, CopilotVoiceState } from '@inmobiliaria/contracts'
import { KeyRound, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { CopyButton } from '@/components/shared/copy-button'
import { Button } from '@/components/ui/button'
import { toast } from '@/lib/toast'
import { useRotateToolSecret } from './voice-api'

/*
 * Lo que se pega en ElevenLabs: las URLs del webhook de inicio, de las herramientas y del
 * aviso al colgar, y el secreto de la cabecera `x-copilot-voice-secret` (se ve UNA sola vez;
 * generar otro invalida el anterior al instante). Más el consumo de minutos del mes.
 */

function UrlRow({ label, hint, url }: { label: string; hint: string; url: string }) {
  return (
    <li className="grid gap-1 rounded-xl border bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-sm">{label}</span>
        <CopyButton value={url} label={`Copiar URL: ${label}`} />
      </div>
      <code className="break-all rounded-md bg-muted/60 px-2 py-1 font-mono text-[0.75rem] text-muted-foreground">
        {url}
      </code>
      <span className="text-pretty text-muted-foreground text-xs">{hint}</span>
    </li>
  )
}

export function VoiceUsage({ state }: { state: CopilotVoiceState }) {
  const used = Math.ceil(state.usage.usedSeconds / 60)
  const cap = state.monthlyMinutes
  const pct = cap > 0 ? Math.min(100, (used / cap) * 100) : 100
  const near = pct >= state.warnPercent
  return (
    <div className="grid gap-1.5 rounded-xl border bg-card p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium text-sm">Minutos de este mes</span>
        <span className="text-sm tabular-nums">
          <strong>{used}</strong>
          <span className="text-muted-foreground">
            {' '}
            de {cap} · {state.usage.calls} {state.usage.calls === 1 ? 'llamada' : 'llamadas'}
          </span>
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div
          className={near ? 'h-full rounded-full bg-warning' : 'h-full rounded-full bg-primary'}
          style={{ width: `${pct}%`, transition: 'width .5s cubic-bezier(.22,1,.36,1)' }}
        />
      </div>
      <span className="text-muted-foreground text-xs">
        Cuenta toda llamada, también las rechazadas (ElevenLabs cobra cada conversación).
      </span>
    </div>
  )
}

export function VoiceConnect({ state }: { state: CopilotVoiceState }) {
  const rotate = useRotateToolSecret()
  const [shown, setShown] = useState<CopilotVoiceSecret | null>(null)
  const generate = () =>
    rotate.mutate(undefined, {
      onSuccess: setShown,
      onError: (err) => toast.error(err.message),
    })
  return (
    <section aria-labelledby="voice-connect" className="grid gap-3">
      <h5 id="voice-connect" className="font-medium text-sm">
        Conexión con ElevenLabs
      </h5>
      {state.urls ? (
        <ul className="grid gap-2">
          <UrlRow
            label="Webhook de inicio"
            hint="Agent › Security › «Fetch initiation client data from webhook» (POST, con la cabecera)."
            url={state.urls.init}
          />
          <UrlRow
            label="Herramientas"
            hint="Dos «Webhook tools»: …/pin y …/copiloto (POST, con la cabecera). Ver la guía."
            url={state.urls.tools}
          />
          <UrlRow
            label="Al colgar"
            hint="Settings › Webhooks › post-call transcription, con firma HMAC."
            url={state.urls.postCall}
          />
        </ul>
      ) : (
        <p className="rounded-xl bg-muted/50 px-3 py-2.5 text-muted-foreground text-sm">
          Guarda los datos o genera el secreto para ver las URLs.
        </p>
      )}
      <div className="grid gap-2 rounded-xl border bg-card p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="grid gap-0.5">
            <span className="flex flex-wrap items-center gap-x-1.5 font-medium text-sm">
              <KeyRound className="size-4 text-primary" aria-hidden="true" />
              Cabecera secreta
              <code className="rounded bg-muted/60 px-1 font-mono font-normal text-xs">
                x-copilot-voice-secret
              </code>
            </span>
            <span className="text-muted-foreground text-xs">
              {state.toolSecretSet
                ? 'Guardada. Generar otra deja de aceptar la anterior al instante.'
                : 'Aún no hay: genérala y pégala en ElevenLabs como «secret».'}
            </span>
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={generate}
            loading={rotate.isPending}
          >
            {state.toolSecretSet ? 'Generar otra' : 'Generar'}
          </Button>
        </div>
        {shown && (
          <div className="grid gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3">
            <p className="flex items-start gap-2 text-sm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
              Cópiala ahora: no se vuelve a mostrar.
            </p>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-md bg-card px-2 py-1.5 font-mono text-xs">
                {shown.secret}
              </code>
              <CopyButton value={shown.secret} label="Copiar la cabecera secreta" />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="justify-self-end"
              onClick={() => setShown(null)}
            >
              Ya la guardé
            </Button>
          </div>
        )}
      </div>
    </section>
  )
}
