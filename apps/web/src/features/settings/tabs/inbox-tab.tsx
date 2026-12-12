import {
  ASSISTANT_RESUME_HOURS,
  type DeletedContentVisibility,
  type DeleteForEveryonePolicy,
  INBOX_MEDIA_SETTINGS_DEFAULTS,
  type InboxMediaSettings,
  STALE_CONVERSATION_HOURS,
} from '@inmobiliaria/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import type { SectionProps } from '@/components/shared/sectioned-page'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { RangeField } from '../components/range-field'
import { SaveBar } from '../components/save-bar'
import { SettingsSection, TabSkeleton } from '../components/settings-section'
import { tenantQuery } from '../queries'
import { useUpdateTenant } from '../use-tenant-mutations'
import { AiAssistSection } from './inbox-ai-assist-section'
import { AiMediaSection } from './inbox-ai-media-section'

/*
 * Configuración › Bandeja: lo editable de la Bandeja, sin tocar código. Los límites del
 * canal (Meta: fotos 5 MB…) siguen aplicando: el menor de los dos manda. Quién ve lo
 * eliminado u oculto, quién oculta y el «escribiendo…» hacia el cliente. Hasta qué antigüedad
 * el Empleado IA atiende lo pendiente del cliente al devolverle el chat.
 */

const POLICIES: Record<DeleteForEveryonePolicy, string> = {
  admins: 'Solo administradores',
  author_and_admins: 'Quien lo envió y los administradores',
  team: 'Todo el equipo (asesores y administradores)',
}

const VISIBILITY: Record<DeletedContentVisibility, string> = {
  team: 'Todo el equipo (también solo lectura)',
  writers: 'Asesores y administradores',
  admins: 'Solo administradores',
}

function PolicySelect<T extends string>({
  id,
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  id: string
  label: string
  value: T
  options: Record<T, string>
  disabled: boolean
  onChange: (v: T) => void
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={(v) => onChange(v as T)} disabled={disabled}>
        <SelectTrigger id={id} className="w-full sm:w-96">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.entries(options) as [T, string][]).map(([k, v]) => (
            <SelectItem key={k} value={k}>
              {v}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export default function InboxTab({ canManage }: SectionProps) {
  const query = useQuery(tenantQuery)
  const qc = useQueryClient()
  const update = useUpdateTenant({ successMessage: 'Bandeja actualizada' })
  const saved = query.data?.settings.inbox ?? INBOX_MEDIA_SETTINGS_DEFAULTS
  const [draft, setDraft] = useState<InboxMediaSettings>(saved)
  useEffect(() => setDraft(saved), [saved])
  if (query.isPending) return <TabSkeleton rows={4} />
  if (query.isError) return <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  const set = <K extends keyof InboxMediaSettings>(k: K, v: InboxMediaSettings[K]) =>
    setDraft((d) => ({ ...d, [k]: v }))
  const save = () =>
    update.mutate(
      { settings: { inbox: draft } },
      { onSuccess: () => void qc.invalidateQueries({ queryKey: ['inbox', 'media-settings'] }) },
    )

  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)] gap-6"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      <SettingsSection
        title="Fotos y videos"
        description="Cómo se ven en el chat. Los videos nunca se descargan solos: se cargan al tocarlos."
        readOnly={!canManage}
      >
        <div className="flex items-center justify-between gap-4 rounded-xl border p-4">
          <div className="grid gap-0.5">
            <Label htmlFor="inbox-autoload">Mostrar las fotos automáticamente</Label>
            <span className="text-muted-foreground text-xs">
              Si lo apagas, cada foto muestra «Ver foto» y se descarga al tocarla (ahorra datos).
            </span>
          </div>
          <Switch
            id="inbox-autoload"
            checked={draft.auto_load_images}
            disabled={!canManage}
            onCheckedChange={(v) => set('auto_load_images', v)}
          />
        </div>
      </SettingsSection>

      <SettingsSection
        title="Adjuntos y notas de voz"
        description="Límites para lo que envía tu equipo. El canal puede imponer uno menor (WhatsApp de Meta: fotos de 5 MB)."
        readOnly={!canManage}
      >
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 rounded-xl border p-4">
          <RangeField
            id="inbox-max-mb"
            label="Tamaño máximo de un adjunto"
            value={draft.max_attachment_mb}
            min={1}
            max={100}
            unit="MB"
            disabled={!canManage}
            onChange={(v) => set('max_attachment_mb', v)}
          />
          <RangeField
            id="inbox-max-rec"
            label="Duración máxima de una nota de voz"
            value={draft.max_recording_minutes}
            min={1}
            max={30}
            unit="min"
            disabled={!canManage}
            onChange={(v) => set('max_recording_minutes', v)}
          />
        </div>
      </SettingsSection>

      {/* Grupos de WhatsApp de la línea en la Bandeja (efecto inmediato). */}
      <SettingsSection
        title="Grupos de WhatsApp"
        description="Los grupos donde está tu línea por QR se ven en la Bandeja, con quién escribió cada mensaje. El Empleado IA nunca los lee ni responde (salvo el copiloto cuando lo mencionan)."
        readOnly={!canManage}
      >
        <div className="flex items-center justify-between gap-4 rounded-xl border p-4">
          <div className="grid gap-0.5">
            <Label htmlFor="inbox-groups">Mostrar grupos en la Bandeja</Label>
            <span className="text-muted-foreground text-xs">
              Si lo apagas, los mensajes nuevos de los grupos no se guardan y el filtro «Grupos»
              desaparece.
            </span>
          </div>
          <Switch
            id="inbox-groups"
            checked={draft.show_groups}
            disabled={!canManage}
            onCheckedChange={(v) => set('show_groups', v)}
          />
        </div>
      </SettingsSection>

      <AiMediaSection draft={draft} canManage={canManage} set={set} />
      <AiAssistSection draft={draft} canManage={canManage} set={set} />

      <SettingsSection
        title="Eliminar para todos"
        description="Quién puede borrar un mensaje también en el WhatsApp del cliente (dentro del tiempo que WhatsApp permite). Queda en la auditoría."
        readOnly={!canManage}
      >
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-xl border p-4">
          <Label htmlFor="inbox-delete">Pueden eliminar para todos</Label>
          <Select
            value={draft.delete_for_everyone}
            onValueChange={(v) => set('delete_for_everyone', v as DeleteForEveryonePolicy)}
            disabled={!canManage}
          >
            <SelectTrigger id="inbox-delete" className="w-full sm:w-96">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(POLICIES).map(([k, v]) => (
                <SelectItem key={k} value={k}>
                  {v}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </SettingsSection>

      <SettingsSection
        title="Trazabilidad de mensajes"
        description="Nada se pierde: lo que el cliente borra, lo que un asesor borra desde el celular y lo eliminado u oculto desde el CRM sigue en el chat con su etiqueta, su hora y su historial. Solo la supresión de datos (Ley 1581) lo borra de verdad."
        readOnly={!canManage}
      >
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 rounded-xl border p-4">
          <PolicySelect
            id="inbox-removed-view"
            label="Ven el contenido de lo eliminado u oculto"
            value={draft.deleted_content_visibility}
            options={VISIBILITY}
            disabled={!canManage}
            onChange={(v) => set('deleted_content_visibility', v)}
          />
          <PolicySelect
            id="inbox-hide"
            label="Pueden «Eliminar para mí» (ocultar del chat en el CRM)"
            value={draft.hide_for_me}
            options={POLICIES}
            disabled={!canManage}
            onChange={(v) => set('hide_for_me', v)}
          />
          <div className="flex items-center justify-between gap-4">
            <div className="grid gap-0.5">
              <Label htmlFor="inbox-typing">
                El cliente ve «escribiendo…» cuando el asesor escribe
              </Label>
              <span className="text-muted-foreground text-xs">
                Como en WhatsApp. El «escribiendo…» del cliente se ve en el chat cuando la vía lo
                informa (WhatsApp por QR).
              </span>
            </div>
            <Switch
              id="inbox-typing"
              checked={draft.share_typing}
              disabled={!canManage}
              onCheckedChange={(v) => set('share_typing', v)}
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div className="grid gap-0.5">
              <Label htmlFor="inbox-assistant-typing">
                El cliente ve «escribiendo…» mientras el Empleado IA prepara la respuesta
              </Label>
              <span className="text-muted-foreground text-xs">
                Desde que lee el mensaje hasta que responde. En la Bandeja siempre ves lo que está
                haciendo («pensando…», «buscando propiedades…»); eso nunca le llega al cliente.
              </span>
            </div>
            <Switch
              id="inbox-assistant-typing"
              checked={draft.assistant_typing}
              disabled={!canManage}
              onCheckedChange={(v) => set('assistant_typing', v)}
            />
          </div>
        </div>
      </SettingsSection>

      <SettingsSection
        title="Al devolverle el chat al Empleado IA"
        description="Cuando alguien del equipo atendía un chat y vuelve a encender el Empleado IA: si lo último lo escribió el cliente y nadie le contestó, el Empleado IA lo atiende de inmediato (lee todo lo pendiente y decide qué responder). Si lo último es del equipo, espera a que el cliente escriba."
        readOnly={!canManage}
      >
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-xl border p-4">
          <RangeField
            id="inbox-resume-hours"
            label="Responde lo pendiente si el último mensaje del cliente tiene menos de"
            value={draft.assistant_resume_max_hours}
            min={ASSISTANT_RESUME_HOURS.min}
            max={ASSISTANT_RESUME_HOURS.max}
            unit="h"
            disabled={!canManage}
            onChange={(v) => set('assistant_resume_max_hours', v)}
          />
          <p className="text-muted-foreground text-xs">
            Si es más viejo, no le escribe solo: espera a que el cliente vuelva a escribir. Por la
            API de WhatsApp (Meta), Instagram y Messenger nunca pasa de 24 h, porque Meta no permite
            mensajes automáticos después.
          </p>
        </div>
      </SettingsSection>

      <SettingsSection
        title="Chats inactivos"
        description="Ningún chat desaparece de la Bandeja por estar quieto: solo sale cuando tu equipo lo archiva o lo elimina. Pasado este tiempo sin mensajes, el chat se marca «Cerrada» y se reabre solo cuando alguien escribe."
        readOnly={!canManage}
      >
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-xl border p-4">
          <RangeField
            id="inbox-stale-hours"
            label="Marcar como «Cerrada» tras"
            value={draft.stale_conversation_hours}
            min={STALE_CONVERSATION_HOURS.min}
            max={STALE_CONVERSATION_HOURS.max}
            unit="h"
            disabled={!canManage}
            onChange={(v) => set('stale_conversation_hours', v)}
          />
          <p className="text-muted-foreground text-xs">
            Si el cliente tenía un puntaje alto, además se avisa al equipo con una escalación.
            Aplica en el siguiente ciclo del proceso automático (cada hora).
          </p>
        </div>
      </SettingsSection>

      {canManage && (
        <SaveBar visible={dirty} saving={update.isPending} onDiscard={() => setDraft(saved)} />
      )}
    </form>
  )
}
