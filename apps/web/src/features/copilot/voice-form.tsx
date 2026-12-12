import {
  type CopilotVoiceInput,
  type CopilotVoiceState,
  copilotVoiceInputSchema,
} from '@inmobiliaria/contracts'
import { CircleCheck, CircleX, PlugZap, ShieldCheck } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/ui/password-input'
import { Switch } from '@/components/ui/switch'
import { useSaveVoice, useTestVoice } from './voice-api'

/*
 * Datos de las llamadas: agente de ElevenLabs, número de WhatsApp (API oficial), topes de
 * minutos y el rechazo de llamadas en la línea por QR. El secreto post-llamada solo se ESCRIBE
 * (vacío = se conserva el guardado). Errores con el MISMO esquema de la API. «Probar» usa la clave
 * de Integraciones contra el agente guardado.
 */

const fromState = (s: CopilotVoiceState): CopilotVoiceInput => ({
  enabled: s.enabled,
  agentId: s.agentId,
  phoneNumberId: s.phoneNumberId,
  displayNumber: s.displayNumber,
  monthlyMinutes: s.monthlyMinutes,
  maxCallMinutes: s.maxCallMinutes,
  warnPercent: s.warnPercent,
  rejectQrCalls: s.rejectQrCalls,
})

const blank = (v: string) => (v.trim() ? v : null)

function NumberField(p: {
  label: string
  hint: string
  value: number
  min: number
  max: number
  suffix: string
  onChange: (n: number) => void
  error?: string
}) {
  return (
    <FormField label={p.label} description={p.hint} error={p.error}>
      <Input
        type="number"
        inputMode="numeric"
        min={p.min}
        max={p.max}
        value={Number.isFinite(p.value) ? p.value : ''}
        onChange={(e) => p.onChange(e.target.valueAsNumber)}
        trailing={<span className="text-muted-foreground text-xs">{p.suffix}</span>}
      />
    </FormField>
  )
}

export function VoiceForm({ state }: { state: CopilotVoiceState }) {
  const saved = fromState(state)
  const [draft, setDraft] = useState<CopilotVoiceInput>(saved)
  const [postCall, setPostCall] = useState('')
  const save = useSaveVoice()
  const test = useTestVoice()
  const qrId = useId()
  const input = { ...draft, ...(postCall.trim() ? { postCallSecret: postCall.trim() } : {}) }
  const parsed = copilotVoiceInputSchema.safeParse(input)
  const errorOf = (field: string) =>
    parsed.success ? undefined : parsed.error.issues.find((i) => i.path[0] === field)?.message
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved) || Boolean(postCall.trim())
  const set = (patch: Partial<CopilotVoiceInput>) => setDraft((d) => ({ ...d, ...patch }))
  const result = test.data ?? state.lastTest
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (parsed.success) save.mutate(parsed.data, { onSuccess: () => setPostCall('') })
      }}
    >
      <div className="grid gap-4 md:grid-cols-2">
        <FormField
          label="ID del agente de ElevenLabs"
          description="ElevenLabs › Agents › tu agente › ID (agent_…)."
          error={errorOf('agentId')}
        >
          <Input
            value={draft.agentId ?? ''}
            placeholder="agent_…"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => set({ agentId: blank(e.target.value) })}
          />
        </FormField>
        <FormField
          label="ID del número de WhatsApp (phone_number_id)"
          description="WhatsApp Manager › API › el número del copiloto. Solo dígitos."
          error={errorOf('phoneNumberId')}
        >
          <Input
            value={draft.phoneNumberId ?? ''}
            inputMode="numeric"
            placeholder="109876543210"
            autoComplete="off"
            onChange={(e) => set({ phoneNumberId: blank(e.target.value) })}
          />
        </FormField>
        <FormField
          label="Número del copiloto"
          description="El mismo número con indicativo: se lo decimos al equipo cuando llama a la línea por QR."
          error={errorOf('displayNumber')}
        >
          <Input
            value={draft.displayNumber ?? ''}
            inputMode="tel"
            placeholder="+573001234567"
            onChange={(e) => set({ displayNumber: blank(e.target.value) })}
          />
        </FormField>
        <FormField
          label="Secreto del aviso al colgar"
          description={
            state.postCallSecretSet
              ? 'Guardado. Escribe uno nuevo solo para cambiarlo.'
              : 'ElevenLabs › Settings › Webhooks › tu webhook › secreto HMAC.'
          }
          error={postCall.trim() ? errorOf('postCallSecret') : undefined}
        >
          <PasswordInput
            value={postCall}
            placeholder={state.postCallSecretSet ? '•••••••• guardado' : 'wsec_…'}
            autoComplete="new-password"
            onChange={(e) => setPostCall(e.target.value)}
          />
        </FormField>
        <NumberField
          label="Tope de minutos al mes"
          hint="Al llegar, las llamadas se cortan; 0 = apagadas."
          value={draft.monthlyMinutes}
          min={0}
          max={100000}
          suffix="min"
          error={errorOf('monthlyMinutes')}
          onChange={(monthlyMinutes) => set({ monthlyMinutes })}
        />
        <div className="grid grid-cols-2 gap-3">
          <NumberField
            label="Máximo por llamada"
            hint="Corta la llamada."
            value={draft.maxCallMinutes}
            min={1}
            max={60}
            suffix="min"
            error={errorOf('maxCallMinutes')}
            onChange={(maxCallMinutes) => set({ maxCallMinutes })}
          />
          <NumberField
            label="Avisar al llegar al"
            hint="Del tope del mes."
            value={draft.warnPercent}
            min={50}
            max={95}
            suffix="%"
            error={errorOf('warnPercent')}
            onChange={(warnPercent) => set({ warnPercent })}
          />
        </div>
      </div>
      <div className="flex items-start justify-between gap-3 rounded-xl border bg-card p-3">
        <div className="grid gap-0.5">
          <Label htmlFor={qrId} className="text-sm">
            Rechazar las llamadas a la línea por QR
          </Label>
          <p className="text-pretty text-muted-foreground text-xs">
            Esa línea no puede contestar. A una persona del equipo le escribimos a dónde llamar (o
            que escriba o mande una nota de voz); a un cliente no se le escribe nada.
          </p>
        </div>
        <Switch
          id={qrId}
          checked={draft.rejectQrCalls}
          onCheckedChange={(rejectQrCalls) => set({ rejectQrCalls })}
        />
      </div>
      {result && (
        <p
          role="status"
          className={
            result.ok
              ? 'flex items-start gap-2 rounded-xl bg-success/10 px-3 py-2.5 text-sm text-success'
              : 'flex items-start gap-2 rounded-xl bg-destructive/10 px-3 py-2.5 text-destructive text-sm'
          }
        >
          {result.ok ? (
            <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          ) : (
            <CircleX className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          )}
          {result.message}
        </p>
      )}
      <p className="flex items-start gap-2 rounded-xl bg-muted/50 px-3 py-2.5 text-muted-foreground text-xs">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
        <span className="text-pretty">
          Solo atiende a las personas de esta lista con su número de WhatsApp y su PIN. Un número
          desconocido oye «solo para el equipo» y se cuelga, sin IA. Cada cambio se lee en voz y se
          hace solo con el «sí» de quien llama; al colgar le llega el resumen por WhatsApp.
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        <Button
          type="button"
          variant="outline"
          className="mr-auto"
          onClick={() => test.mutate()}
          loading={test.isPending}
          disabled={!state.elevenLabs.connected || !state.agentId || dirty}
          title={dirty ? 'Guarda antes de probar' : undefined}
        >
          <PlugZap aria-hidden="true" />
          Probar
        </Button>
        <div className="flex w-full gap-2 sm:w-auto">
          {dirty && (
            <Button
              type="button"
              variant="outline"
              className="flex-1 sm:flex-none"
              onClick={() => {
                setDraft(saved)
                setPostCall('')
              }}
            >
              Descartar
            </Button>
          )}
          <Button
            type="submit"
            className="flex-1 sm:flex-none"
            disabled={!dirty || !parsed.success}
            loading={save.isPending}
          >
            Guardar
          </Button>
        </div>
      </div>
    </form>
  )
}
