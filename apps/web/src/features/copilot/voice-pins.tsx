import {
  type CopilotVoicePerson,
  type CopilotVoicePin,
  copilotVoicePinInputSchema,
} from '@inmobiliaria/contracts'
import { Lock, LockKeyhole, ShieldOff, Sparkles, X } from 'lucide-react'
import { useState } from 'react'
import { CopyButton } from '@/components/shared/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/lib/toast'
import { useClearVoicePin, useSetVoicePin } from './voice-api'

/*
 * PIN personal de cada persona del copiloto para las llamadas (4–6 dígitos). Lo genera la
 * plataforma (recomendado) o lo escribe el admin con la persona; se ve UNA vez (en la base queda su
 * HMAC). 3 intentos fallidos → bloqueado 15 min (se ve aquí). Solo pueden llamar las personas
 * encendidas, con su WhatsApp conectado y con celular.
 */

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' })

function PinState({ p }: { p: CopilotVoicePerson }) {
  if (!p.canCall) {
    return (
      <Badge variant="outline" className="gap-1 text-muted-foreground">
        <ShieldOff className="size-3" aria-hidden="true" />
        No puede llamar
      </Badge>
    )
  }
  if (p.pin === 'locked' && p.lockedUntil) {
    return (
      <Badge variant="destructive" className="gap-1">
        <Lock className="size-3" aria-hidden="true" />
        Bloqueado hasta {time(p.lockedUntil)}
      </Badge>
    )
  }
  return p.pin === 'set' ? (
    <Badge variant="success" className="gap-1">
      <LockKeyhole className="size-3" aria-hidden="true" />
      Con PIN
    </Badge>
  ) : (
    <Badge variant="warning">Sin PIN</Badge>
  )
}

function PinEditor({
  p,
  onDone,
}: {
  p: CopilotVoicePerson
  onDone: (pin: CopilotVoicePin) => void
}) {
  const [pin, setPin] = useState('')
  const set = useSetVoicePin()
  const parsed = copilotVoicePinInputSchema.safeParse(pin ? { pin } : {})
  const error = pin && !parsed.success ? parsed.error.issues[0]?.message : undefined
  const go = (input: { pin?: string }) =>
    set.mutate(
      { memberId: p.id, input },
      { onSuccess: onDone, onError: (err) => toast.error(err.message) },
    )
  return (
    <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-start">
      <div className="grid gap-1">
        <Input
          aria-label={`PIN de ${p.name} (4 a 6 dígitos)`}
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          placeholder="Escribe 4 a 6 dígitos…"
          value={pin}
          aria-invalid={error ? true : undefined}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
        />
        {error && <span className="text-destructive text-xs">{error}</span>}
      </div>
      <Button
        type="button"
        variant="outline"
        disabled={!pin || !parsed.success}
        loading={set.isPending && Boolean(pin)}
        onClick={() => go({ pin })}
      >
        Guardar este
      </Button>
      <Button type="button" onClick={() => go({})} loading={set.isPending && !pin}>
        <Sparkles aria-hidden="true" />
        Generar al azar
      </Button>
    </div>
  )
}

function PersonRow({ p }: { p: CopilotVoicePerson }) {
  const [editing, setEditing] = useState(false)
  const [shown, setShown] = useState<CopilotVoicePin | null>(null)
  const clear = useClearVoicePin()
  return (
    <li className="grid gap-2 p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="min-w-0 flex-1 basis-full sm:basis-0">
          <span className="block truncate font-medium text-sm">{p.name}</span>
          <span className="text-muted-foreground text-xs tabular-nums">
            {p.phone ?? 'Sin celular (solo WhatsApp con número oculto)'}
          </span>
        </span>
        <PinState p={p} />
        {p.canCall && !editing && (
          <div className="flex gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setEditing(true)
                setShown(null)
              }}
            >
              {p.pin === 'none' ? 'Crear PIN' : 'Cambiar PIN'}
            </Button>
            {p.pin !== 'none' && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={`Quitar el PIN de ${p.name}`}
                loading={clear.isPending}
                onClick={() => clear.mutate(p.id)}
              >
                Quitar
              </Button>
            )}
          </div>
        )}
        {editing && (
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Cerrar"
            onClick={() => setEditing(false)}
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </div>
      {editing && (
        <PinEditor
          p={p}
          onDone={(pin) => {
            setShown(pin)
            setEditing(false)
          }}
        />
      )}
      {shown && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-success/40 bg-success/5 p-3">
          <span className="grid gap-0.5">
            <span className="text-muted-foreground text-xs">
              PIN de {shown.memberName} (no se vuelve a mostrar)
            </span>
            <span className="font-mono font-semibold text-2xl tracking-[0.35em] tabular-nums">
              {shown.pin}
            </span>
          </span>
          <CopyButton value={shown.pin} label="Copiar el PIN" />
          <span className="basis-full text-pretty text-muted-foreground text-xs sm:basis-auto sm:flex-1">
            Dáselo en persona. Al llamar al copiloto lo dirá en voz; 3 errores lo bloquean 15
            minutos.
          </span>
          <Button type="button" variant="ghost" size="sm" onClick={() => setShown(null)}>
            Listo
          </Button>
        </div>
      )}
    </li>
  )
}

export function VoicePins({ people }: { people: CopilotVoicePerson[] }) {
  return (
    <section aria-labelledby="voice-pins" className="grid gap-2">
      <div className="grid gap-0.5">
        <h5 id="voice-pins" className="font-medium text-sm">
          Quién puede llamar
        </h5>
        <p className="text-pretty text-muted-foreground text-xs">
          Las personas del copiloto encendidas, con su WhatsApp conectado y con PIN. Llaman desde
          ese mismo WhatsApp.
        </p>
      </div>
      {people.length ? (
        <ul className="divide-y rounded-xl border">
          {people.map((p) => (
            <PersonRow key={p.id} p={p} />
          ))}
        </ul>
      ) : (
        <p className="rounded-xl bg-muted/50 px-3 py-2.5 text-muted-foreground text-sm">
          Agrega personas arriba en «Copiloto del equipo».
        </p>
      )}
    </section>
  )
}
