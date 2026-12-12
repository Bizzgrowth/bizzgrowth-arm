import type { CopilotVoiceState } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Mic, PhoneCall, ShieldCheck, Smartphone } from 'lucide-react'
import { useId } from 'react'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { copilotVoiceQuery, useSaveVoice } from './voice-api'
import { VoiceConnect, VoiceUsage } from './voice-connect'
import { VoiceForm } from './voice-form'
import { VoicePins } from './voice-pins'
import { VoiceSteps } from './voice-steps'

/*
 * Configuración › Notificaciones › Copiloto del equipo › «Llamadas de voz». Llamar por
 * WhatsApp al número del copiloto y pedirle lo mismo que por chat, con PIN y el «sí» hablado.
 * Mientras falte algo (API oficial de WhatsApp con llamadas, ElevenLabs, el agente, el secreto,
 * el aviso al colgar, el PIN) queda apagado y el paso a paso dice qué hacer y dónde.
 */

const HOW = [
  { icon: Smartphone, text: 'Desde tu WhatsApp, llama al número del copiloto.' },
  { icon: ShieldCheck, text: 'Di tu PIN personal (3 intentos).' },
  { icon: Mic, text: 'Pide lo mismo que por chat; los cambios se hacen con tu «sí».' },
]

function Status({ state }: { state: CopilotVoiceState }) {
  if (state.ready) return <Badge variant="success">Lista</Badge>
  if (!state.enabled) return <Badge variant="outline">Apagada</Badge>
  return <Badge variant="warning">Falta conectar</Badge>
}

function PowerSwitch({ state }: { state: CopilotVoiceState }) {
  const id = useId()
  const save = useSaveVoice()
  return (
    <div className="flex items-center gap-2 rounded-full border bg-muted/30 py-1 pr-1.5 pl-3">
      <Label htmlFor={id} className="text-sm">
        <span className="sr-only">Llamadas de voz: </span>
        {state.enabled ? 'Encendidas' : 'Apagadas'}
      </Label>
      <Switch
        id={id}
        checked={state.enabled}
        disabled={save.isPending}
        onCheckedChange={(enabled) =>
          save.mutate({
            enabled,
            agentId: state.agentId,
            phoneNumberId: state.phoneNumberId,
            displayNumber: state.displayNumber,
            monthlyMinutes: state.monthlyMinutes,
            maxCallMinutes: state.maxCallMinutes,
            warnPercent: state.warnPercent,
            rejectQrCalls: state.rejectQrCalls,
          })
        }
      />
    </div>
  )
}

export function CopilotVoiceCalls() {
  const q = useQuery(copilotVoiceQuery())
  return (
    <section aria-labelledby="voice-calls-title" className="grid gap-4 border-t pt-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid min-w-0 flex-1 basis-[20rem] gap-1">
          <h4 id="voice-calls-title" className="flex flex-wrap items-center gap-2 font-medium">
            <PhoneCall className="size-4 text-primary" aria-hidden="true" />
            Llamadas de voz
            {q.data && <Status state={q.data} />}
          </h4>
          <p className="max-w-prose text-pretty text-muted-foreground text-sm">
            El equipo llama por WhatsApp al número del copiloto y le habla: consultas al instante y
            cambios con un «sí». Solo personas de esta lista con su PIN; los clientes nunca.
          </p>
        </div>
        {q.data && <PowerSwitch state={q.data} />}
      </div>
      {q.isPending ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : q.isError ? (
        <p className="text-destructive text-sm">{q.error.message}</p>
      ) : (
        <div className="grid gap-5">
          <ol className="grid gap-2 sm:grid-cols-3">
            {HOW.map(({ icon: Icon, text }, i) => (
              <li
                key={text}
                className="flex items-start gap-2.5 rounded-xl bg-primary/5 px-3 py-2.5 text-sm dark:bg-primary/10"
              >
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-card text-primary shadow-xs">
                  <Icon className="size-3.5" aria-hidden="true" />
                </span>
                <span className="text-pretty">
                  <span className="sr-only">Paso {i + 1}: </span>
                  {text}
                </span>
              </li>
            ))}
          </ol>
          {!q.data.ready && <VoiceSteps state={q.data} />}
          <VoiceForm key={q.data.updatedAt ?? 'nuevo'} state={q.data} />
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
            <VoiceConnect state={q.data} />
            <div className="grid content-start gap-3">
              <h5 className="font-medium text-sm">Consumo</h5>
              <VoiceUsage state={q.data} />
            </div>
          </div>
          <VoicePins people={q.data.people} />
        </div>
      )}
    </section>
  )
}
