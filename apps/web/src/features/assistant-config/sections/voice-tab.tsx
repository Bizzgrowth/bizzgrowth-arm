import {
  type AssistantVoiceConfig,
  VOICE_ASSIGNMENT_LABELS,
  VOICE_ASSIGNMENTS,
  VOICE_MAX_CHARS_LIMIT,
  VOICE_MODEL_LABELS,
  VOICE_MODELS,
  VOICE_TRIGGER_LABELS,
  VOICE_TRIGGERS,
} from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { AlertTriangle, Info, ShieldCheck } from 'lucide-react'
import { useId, useState } from 'react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import type { SectionProps } from '@/components/shared/sectioned-page'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { SaveBar } from '@/features/settings/components/save-bar'
import { SettingsSection, TabSkeleton } from '@/features/settings/components/settings-section'
import { errorMessage } from '@/features/settings/form-utils'
import { queryKeys } from '@/lib/query-keys'
import { toast } from '@/lib/toast'
import {
  assistantStateQuery,
  assistantVoiceQuery,
  saveVoiceConfig,
  voiceCatalogQuery,
} from '../api'
import { VoiceChoiceGroup } from '../components/voice-choice-group'
import { VoicePicker } from '../components/voice-picker'
import { mismatchedVoices } from '../voice-gender'

/*
 * Pestaña «Voz» del Empleado IA: que a veces responda con notas de voz naturales
 * (ElevenLabs, con la cuenta del cliente). Se guarda y aplica de inmediato (no es parte del
 * borrador/publicación del flujo). Lo que lleva listas, enlaces, precios, direcciones o datos de
 * cita va SIEMPRE por texto: no se configura.
 */

const MODEL_HINTS = {
  economico: 'Rápida y barata en créditos. Recomendada para empezar.',
  natural: 'Más expresiva y cálida; gasta más créditos por audio.',
} as const
const ASSIGNMENT_HINTS = {
  shared: 'Siempre suena la misma voz (la primera del grupo).',
  per_chat:
    'A cada cliente se le asigna una voz del grupo al azar la primera vez y queda fija para siempre.',
} as const
const TRIGGER_HINTS = {
  off: 'Nunca responde con voz.',
  on_audio: 'Si el cliente te manda una nota de voz, le responde en voz.',
  percent: 'Un porcentaje de sus respuestas sale en voz.',
  always: 'Responde en voz cada vez que se pueda.',
} as const

export default function VoiceTab({ canManage }: SectionProps) {
  const query = useQuery(assistantVoiceQuery)
  if (query.isPending) return <TabSkeleton rows={4} />
  if (query.isError) return <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
  return (
    <VoiceForm
      key={query.data.updatedAt ?? 'new'}
      saved={query.data.config}
      connected={query.data.connected}
      keyLast4={query.data.keyLast4}
      canManage={canManage}
    />
  )
}

function VoiceForm({
  saved,
  connected,
  keyLast4,
  canManage,
}: {
  saved: AssistantVoiceConfig
  connected: boolean
  keyLast4: string | null
  canManage: boolean
}) {
  const id = useId()
  const qc = useQueryClient()
  const [draft, setDraft] = useState<AssistantVoiceConfig>(saved)
  const catalog = useQuery({ ...voiceCatalogQuery, enabled: connected })
  const state = useQuery(assistantStateQuery)
  const persona = state.data?.draft.nodes.welcome.assistant_name ?? null
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  const set = <K extends keyof AssistantVoiceConfig>(k: K, v: AssistantVoiceConfig[K]) =>
    setDraft((d) => ({ ...d, [k]: v }))

  const save = useMutation({
    mutationFn: saveVoiceConfig,
    meta: { silentError: true },
    onSuccess: (s) => {
      qc.setQueryData(queryKeys.assistantConfig.voice(), s)
      toast.success('Voz guardada: aplica desde el próximo mensaje')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const mismatch = mismatchedVoices(persona, draft.voices)
  const locked = !canManage

  return (
    <form
      className="grid min-w-0 gap-6"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate(draft)
      }}
    >
      <SettingsSection
        title={
          <>
            Respuestas por voz
            <Badge variant={draft.enabled && connected ? 'success' : 'secondary'}>
              {draft.enabled && connected ? 'Activas' : 'Apagadas'}
            </Badge>
          </>
        }
        description="El Empleado IA puede contestar con notas de voz naturales, con acento colombiano. Usa tu propia cuenta de ElevenLabs: los créditos se descuentan de ella."
        readOnly={locked}
        actions={
          <div className="flex items-center gap-2">
            <Label htmlFor={`${id}-on`} className="text-sm">
              Activar voz
            </Label>
            <Switch
              id={`${id}-on`}
              checked={draft.enabled}
              disabled={locked || !connected}
              onCheckedChange={(v) => set('enabled', v)}
            />
          </div>
        }
      >
        {!connected ? (
          <div
            role="status"
            className="flex flex-wrap items-start gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <div className="grid gap-1">
              <p className="font-medium">Conecta tu cuenta de ElevenLabs</p>
              <p className="text-muted-foreground">
                Pega tu clave de API en{' '}
                <Link
                  to="/conectores"
                  search={{ tab: 'integrations' }}
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  Conectores › Integraciones
                </Link>{' '}
                y vuelve aquí para elegir las voces.
              </p>
            </div>
          </div>
        ) : (
          <p className="flex items-start gap-2 text-muted-foreground text-xs">
            <ShieldCheck className="mt-px size-4 shrink-0 text-success" aria-hidden="true" />
            <span>
              Cuenta de ElevenLabs conectada{keyLast4 ? ` (clave que termina en ${keyLast4})` : ''}.
              {catalog.data && (
                <>
                  {' '}
                  Plan {catalog.data.plan.tier}:{' '}
                  <strong className="text-foreground">
                    {catalog.data.plan.creditsLeft.toLocaleString('es-CO')}
                  </strong>{' '}
                  créditos disponibles.
                </>
              )}
            </span>
          </p>
        )}
      </SettingsSection>

      {connected && (
        <>
          <SettingsSection
            title="Voces del Empleado IA"
            description="Elige las voces que puede usar (escucha cada una con el botón). Con una sola, siempre suena esa."
            readOnly={locked}
          >
            {catalog.isPending ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-16 rounded-xl" />
                ))}
              </div>
            ) : catalog.isError ? (
              <QueryErrorState error={catalog.error} onRetry={() => catalog.refetch()} />
            ) : (
              <VoicePicker
                available={catalog.data.voices}
                selected={draft.voices}
                onChange={(v) => set('voices', v)}
                disabled={locked}
              />
            )}
            {draft.voices.length > 0 && (
              <p className="mt-3 text-muted-foreground text-xs">
                {draft.voices.length === 1
                  ? '1 voz elegida.'
                  : `${draft.voices.length} voces elegidas.`}
              </p>
            )}
            {mismatch.length > 0 && (
              <p
                role="status"
                className="mt-3 flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2 text-xs"
              >
                <AlertTriangle className="mt-px size-4 shrink-0 text-warning" aria-hidden="true" />
                <span>
                  Tu Empleado IA se presenta como «{persona}», pero {mismatch.join(', ')}{' '}
                  {mismatch.length === 1 ? 'tiene' : 'tienen'} una voz de otro género. Puedes
                  dejarla, solo es un aviso.
                </span>
              </p>
            )}
          </SettingsSection>

          <SettingsSection
            title="Cómo y cuándo habla"
            description="Los cambios aplican desde el siguiente mensaje de un cliente."
            readOnly={locked}
            contentClassName="grid gap-6"
          >
            <VoiceChoiceGroup
              legend="Calidad de la voz"
              value={draft.model}
              onChange={(v) => set('model', v)}
              disabled={locked}
              options={VOICE_MODELS.map((m) => ({
                value: m,
                label: VOICE_MODEL_LABELS[m],
                hint: MODEL_HINTS[m],
              }))}
            />
            <VoiceChoiceGroup
              legend="Asignación de la voz"
              value={draft.assignment}
              onChange={(v) => set('assignment', v)}
              disabled={locked}
              options={VOICE_ASSIGNMENTS.map((a) => ({
                value: a,
                label: VOICE_ASSIGNMENT_LABELS[a],
                hint: ASSIGNMENT_HINTS[a],
              }))}
            />
            <VoiceChoiceGroup
              legend="Cuándo responde con voz"
              value={draft.trigger}
              onChange={(v) => set('trigger', v)}
              disabled={locked}
              options={VOICE_TRIGGERS.map((t) => ({
                value: t,
                label: VOICE_TRIGGER_LABELS[t],
                hint: TRIGGER_HINTS[t],
              }))}
            />
            {draft.trigger === 'percent' && (
              <div className="grid max-w-md gap-2">
                <Label htmlFor={`${id}-pct`}>
                  Porcentaje de respuestas en voz: <strong>{draft.percent} %</strong>
                </Label>
                <Slider
                  id={`${id}-pct`}
                  aria-label="Porcentaje de respuestas en voz"
                  min={5}
                  max={100}
                  step={5}
                  value={[draft.percent]}
                  disabled={locked}
                  onValueChange={([v]) => set('percent', v ?? draft.percent)}
                />
              </div>
            )}
            <div className="grid max-w-md gap-2">
              <Label htmlFor={`${id}-max`}>Largo máximo de cada audio (caracteres)</Label>
              <Input
                id={`${id}-max`}
                type="number"
                inputMode="numeric"
                min={50}
                max={VOICE_MAX_CHARS_LIMIT}
                step={50}
                value={draft.max_chars}
                disabled={locked}
                onChange={(e) =>
                  set(
                    'max_chars',
                    Math.min(VOICE_MAX_CHARS_LIMIT, Math.max(50, Number(e.target.value) || 400)),
                  )
                }
              />
              <p className="text-muted-foreground text-xs">
                Lo que pase de este largo sale en texto. 400 caracteres son unos 30 segundos.
              </p>
            </div>
          </SettingsSection>

          <section
            aria-label="Reglas fijas"
            className="flex items-start gap-3 rounded-2xl border bg-card p-4 text-sm"
          >
            <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
            <div className="grid gap-1">
              <p className="font-medium">Siempre por texto (no se puede cambiar)</p>
              <p className="text-muted-foreground text-xs leading-relaxed">
                Listas, enlaces, correos, direcciones, precios, números de cédula o teléfono y los
                datos de una cita nunca se dicen en voz: salen escritos para que el cliente los
                pueda copiar. Si hay una parte conversacional, va en el audio y los datos en un
                mensaje de texto aparte. Si ElevenLabs falla o se queda sin saldo, el cliente recibe
                el texto normal y avisamos al equipo una vez al día.
              </p>
            </div>
          </section>
        </>
      )}
      {canManage && (
        <SaveBar visible={dirty} saving={save.isPending} onDiscard={() => setDraft(saved)} />
      )}
    </form>
  )
}
