import {
  WHATSAPP_RECEPTION_DEFAULTS,
  type WhatsappReceptionSettings,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { RangeField } from '@/features/settings/components/range-field'
import { SaveBar } from '@/features/settings/components/save-bar'
import { SettingsSection, TabSkeleton } from '@/features/settings/components/settings-section'
import { tenantQuery } from '@/features/settings/queries'
import { useUpdateTenant } from '@/features/settings/use-tenant-mutations'

/*
 * Conectores › Canales › WhatsApp › Vigilancia de recepción (`settings.whatsapp_reception`).
 * Una línea por código QR puede quedar «conectada» y enviando, pero sin recibir nada. Si un
 * mensaje enviado no recibe confirmación en el umbral y no llega nada más de WhatsApp, la línea
 * se reinicia sola una vez; si tras la espera sigue igual, se marca «Sin recepción» y se avisa a
 * los destinos de Avisos. El admin edita; los demás roles lo ven en solo lectura.
 */

export function ReceptionWatchSection({ canManage }: { canManage: boolean }) {
  const query = useQuery(tenantQuery)
  const update = useUpdateTenant({ successMessage: 'Vigilancia de recepción actualizada' })
  const saved = query.data?.settings.whatsapp_reception ?? WHATSAPP_RECEPTION_DEFAULTS
  const [draft, setDraft] = useState<WhatsappReceptionSettings>(saved)
  useEffect(() => setDraft(saved), [saved])
  if (query.isPending) return <TabSkeleton rows={1} />
  if (query.isError) return <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  const set = <K extends keyof WhatsappReceptionSettings>(k: K, v: WhatsappReceptionSettings[K]) =>
    setDraft((d) => ({ ...d, [k]: v }))

  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)] gap-6"
      onSubmit={(e) => {
        e.preventDefault()
        update.mutate({ settings: { whatsapp_reception: draft } })
      }}
    >
      <SettingsSection
        title="Vigilancia de recepción"
        description="Una línea por código QR puede seguir «conectada» y enviando, pero sin recibir mensajes. Si pasa, se reinicia sola una vez y, si sigue igual, se marca «Sin recepción» y se avisa a los destinos de Avisos."
        readOnly={!canManage}
      >
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 rounded-xl border p-4">
          <div className="flex items-center justify-between gap-4">
            <div className="grid gap-0.5">
              <Label htmlFor="reception-enabled">Vigilar que las líneas por QR reciban</Label>
              <span className="text-muted-foreground text-xs">
                Sin mensajes enviados no se revisa nada: de noche, si nadie escribe, no hay aviso.
              </span>
            </div>
            <Switch
              id="reception-enabled"
              checked={draft.enabled}
              disabled={!canManage}
              onCheckedChange={(v) => set('enabled', v)}
            />
          </div>
          <RangeField
            id="reception-threshold"
            label="Espera de la confirmación de un mensaje enviado"
            value={draft.threshold_minutes}
            min={3}
            max={240}
            unit="min"
            disabled={!canManage || !draft.enabled}
            onChange={(v) => set('threshold_minutes', v)}
          />
          <RangeField
            id="reception-wait"
            label="Espera tras reiniciar la línea antes de avisar"
            value={draft.restart_wait_minutes}
            min={2}
            max={60}
            unit="min"
            disabled={!canManage || !draft.enabled}
            onChange={(v) => set('restart_wait_minutes', v)}
          />
        </div>
      </SettingsSection>
      {canManage && (
        <SaveBar visible={dirty} saving={update.isPending} onDiscard={() => setDraft(saved)} />
      )}
    </form>
  )
}
