import {
  type InboxMediaSettings,
  REPLY_SUGGEST_DAILY,
  VOICE_SUMMARY_SECONDS,
} from '@inmobiliaria/contracts'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { RangeField } from '../components/range-field'
import { SettingsSection } from '../components/settings-section'

/*
 * Configuración › Bandeja — ayudas de la IA al equipo:
 *   Respuesta sugerida al asesor (el botón siempre; la automática al tomar, apagada por
 *         defecto porque gasta) y el tope diario de la inmobiliaria.
 *   Resumen de las notas de voz LARGAS (equipo al copiloto: encendido; clientes: apagado).
 */

type Set = <K extends keyof InboxMediaSettings>(k: K, v: InboxMediaSettings[K]) => void

function Toggle({
  id,
  label,
  help,
  checked,
  disabled,
  onChange,
}: {
  id: string
  label: string
  help: string
  checked: boolean
  disabled: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="grid gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        <span className="text-muted-foreground text-xs">{help}</span>
      </div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  )
}

export function AiAssistSection({
  draft,
  canManage,
  set,
}: {
  draft: InboxMediaSettings
  canManage: boolean
  set: Set
}) {
  const ro = !canManage
  return (
    <SettingsSection
      title="Ayudas de la IA para tu equipo"
      description="Borradores de respuesta para el asesor y resúmenes de las notas de voz largas. Nada se le envía solo a un cliente: el asesor revisa, edita o descarta."
      readOnly={ro}
      contentClassName="grid grid-cols-[minmax(0,1fr)] gap-4"
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 rounded-xl border p-4">
        <p className="font-medium text-sm">Respuesta sugerida</p>
        <Toggle
          id="inbox-suggest-on-take"
          label="Sugerir sola al tomar un chat"
          help="Al tomar un chat (o abrir uno que atiendes) cuyo último mensaje es del cliente, la IA prepara un borrador con el chat, la ficha y los inmuebles conversados. Apagado, el asesor la pide con «Sugerir respuesta»."
          checked={draft.ai_reply_suggest_on_take}
          disabled={ro}
          onChange={(v) => set('ai_reply_suggest_on_take', v)}
        />
        <RangeField
          id="inbox-suggest-daily"
          label="Sugerencias por día (toda la inmobiliaria)"
          value={draft.ai_reply_suggest_daily_limit}
          min={REPLY_SUGGEST_DAILY.min}
          max={REPLY_SUGGEST_DAILY.max}
          unit="al día"
          disabled={ro}
          onChange={(v) => set('ai_reply_suggest_daily_limit', v)}
        />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 rounded-xl border p-4">
        <p className="font-medium text-sm">Notas de voz largas</p>
        <RangeField
          id="inbox-voice-summary-seconds"
          label="Desde cuántos segundos se resume una nota de voz"
          value={draft.voice_summary_min_seconds}
          min={VOICE_SUMMARY_SECONDS.min}
          max={VOICE_SUMMARY_SECONDS.max}
          unit="s"
          disabled={ro}
          onChange={(v) => set('voice_summary_min_seconds', v)}
        />
        <Toggle
          id="inbox-voice-summary-team"
          label="Copiloto: resumir las del equipo"
          help="Cuando alguien del equipo le manda al copiloto una nota de voz larga, la respuesta trae arriba un resumen de 3 líneas y los pendientes; los cambios se proponen con SÍ como siempre."
          checked={draft.voice_summary_team}
          disabled={ro}
          onChange={(v) => set('voice_summary_team', v)}
        />
        <Toggle
          id="inbox-voice-summary-clients"
          label="Bandeja: resumir las de los clientes"
          help="Junto a la transcripción del audio del cliente se ve un resumen con sus pedidos (solo tu equipo). Cada nota larga es una consulta más a la IA."
          checked={draft.voice_summary_clients}
          disabled={ro}
          onChange={(v) => set('voice_summary_clients', v)}
        />
      </div>
    </SettingsSection>
  )
}
