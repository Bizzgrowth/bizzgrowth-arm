import type { CopilotVoiceMissing, CopilotVoiceState } from '@inmobiliaria/contracts'
import { Check, Circle } from 'lucide-react'
import { m } from 'motion/react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/*
 * «Para encenderla»: los pasos que faltan para que las llamadas funcionen, en el orden en
 * que el dueño los hace (Meta → ElevenLabs → este panel). Cada paso dice qué es, dónde se hace y
 * se marca solo cuando la API confirma que está listo (`missing` del estado).
 */

interface Step {
  key: CopilotVoiceMissing | 'meta_calls'
  title: string
  body: ReactNode
}

const STEPS: Step[] = [
  {
    key: 'phone_number_id',
    title: 'Número de WhatsApp en la API oficial, con llamadas',
    body: (
      <>
        Un número de WhatsApp Business en la <strong>API oficial de Meta (Cloud API)</strong>,
        recomendado uno aparte solo para el equipo. En WhatsApp Manager › Números › Configuración de
        llamadas: «Permitir llamadas». Escribe abajo su <em>phone_number_id</em>. La línea actual
        por QR no puede contestar llamadas.
      </>
    ),
  },
  {
    key: 'elevenlabs_key',
    title: 'Cuenta de ElevenLabs conectada',
    body: (
      <>
        En Configuración › Integraciones › ElevenLabs, con una clave que tenga permiso de
        <strong> ElevenAgents</strong> (agentes) y un plan con minutos de llamada.
      </>
    ),
  },
  {
    key: 'agent_id',
    title: 'Agente de voz creado e importado el número',
    body: (
      <>
        En ElevenLabs › Agents: crea el agente (español, la voz que elijas) con el prompt de la
        guía; en Channels › WhatsApp importa el número, asígnale el agente y apaga «Enable
        messaging» (solo llamadas). Escribe abajo su ID (<em>agent_…</em>).
      </>
    ),
  },
  {
    key: 'tool_secret',
    title: 'Herramientas conectadas a la plataforma',
    body: (
      <>
        Genera el secreto aquí abajo y, en el agente, crea el webhook de inicio y las herramientas
        <strong> pin</strong> y <strong>copiloto</strong> con esas URLs y la cabecera secreta.
      </>
    ),
  },
  {
    key: 'post_call_secret',
    title: 'Aviso al colgar (post-llamada)',
    body: (
      <>
        En ElevenLabs › Settings › Webhooks: la URL «Al colgar» con firma HMAC. Pega aquí su secreto
        (sin él no hay resumen por WhatsApp ni se cuentan bien los minutos).
      </>
    ),
  },
  {
    key: 'copilot_off',
    title: 'Copiloto del equipo encendido',
    body: <>El interruptor de arriba de esta sección.</>,
  },
  {
    key: 'no_pins',
    title: 'Al menos una persona con PIN',
    body: (
      <>
        Solo llaman las personas encendidas, con su WhatsApp conectado y con PIN personal (lista de
        abajo).
      </>
    ),
  },
]

export function VoiceSteps({ state }: { state: CopilotVoiceState }) {
  const missing = new Set(state.missing)
  const done = STEPS.filter((s) => !missing.has(s.key as CopilotVoiceMissing)).length
  return (
    <section aria-labelledby="voice-steps" className="grid gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h5 id="voice-steps" className="font-medium text-sm">
          Para encenderla
        </h5>
        <span className="text-muted-foreground text-xs tabular-nums">
          {done} de {STEPS.length} listos
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <m.div
          className="h-full rounded-full bg-success"
          initial={false}
          animate={{ width: `${(done / STEPS.length) * 100}%` }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        />
      </div>
      <ol className="grid gap-2 md:grid-cols-2">
        {STEPS.map((s, i) => {
          const ok = !missing.has(s.key as CopilotVoiceMissing)
          return (
            <li
              key={s.key}
              className={cn(
                'flex gap-3 rounded-xl border p-3 transition-colors',
                ok && 'items-center',
                ok ? 'border-success/30 bg-success/5' : 'bg-card',
              )}
            >
              <span
                className={cn(
                  'mt-0.5 grid size-6 shrink-0 place-items-center rounded-full font-medium text-xs',
                  ok ? 'bg-success text-success-foreground' : 'border text-muted-foreground',
                )}
                aria-hidden="true"
              >
                {ok ? <Check className="size-3.5" /> : i + 1}
              </span>
              <div className="grid min-w-0 gap-0.5">
                <p className="flex items-center gap-1.5 font-medium text-sm">
                  {s.title}
                  <span className="sr-only">{ok ? ' (listo)' : ' (falta)'}</span>
                  {!ok && (
                    <Circle className="size-2 fill-warning text-warning" aria-hidden="true" />
                  )}
                </p>
                {!ok && (
                  <p className="text-pretty text-muted-foreground text-xs leading-relaxed">
                    {s.body}
                  </p>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
