import {
  STAFF_NOTICE_DEFAULTS,
  STAFF_NOTICE_KEYS,
  type StaffNoticeKey,
  type Tenant,
  unknownStaffNoticeVariables,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { tenantQuery } from '../queries'
import { useUpdateTenant } from '../use-tenant-mutations'
import { SaveBar } from './save-bar'
import { SettingsSection, TabSkeleton } from './settings-section'
import { StaffNoticeField } from './staff-notice-field'

type Drafts = Record<StaffNoticeKey, string>

const toDrafts = (t: Tenant): Drafts =>
  Object.fromEntries(
    STAFF_NOTICE_KEYS.map((k) => [k, t.settings.notifications.staff_texts[k] ?? '']),
  ) as Drafts

/** Texto propio de un aviso: vacío si no hay o si es igual al de siempre (no se guarda copia). */
const own = (k: StaffNoticeKey, text: string) =>
  text.trim() === STAFF_NOTICE_DEFAULTS[k].trim() ? '' : text.trim()

/** Solo los textos propios, recortados: lo que se guarda. */
const toPayload = (d: Drafts) =>
  Object.fromEntries(
    STAFF_NOTICE_KEYS.flatMap((k) => (own(k, d[k]) ? [[k, own(k, d[k])] as const] : [])),
  ) as Partial<Record<StaffNoticeKey, string>>

/**
 * Configuración › Notificaciones › «Textos de los avisos»: los mensajes que reciben el
 * asesor o el grupo del equipo cuando se agenda, cancela o mueve una cita. Sin texto propio salen
 * como siempre. Solo el administrador los edita (la API vuelve a validarlo).
 */
export function StaffNoticesSection({ canManage }: { canManage: boolean }) {
  const query = useQuery(tenantQuery)
  if (query.isPending) return <TabSkeleton rows={3} />
  if (query.isError) return <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
  return <StaffNoticesForm tenant={query.data} canManage={canManage} />
}

function StaffNoticesForm({ tenant, canManage }: { tenant: Tenant; canManage: boolean }) {
  const update = useUpdateTenant({ successMessage: 'Textos de los avisos guardados' })
  const saved = toDrafts(tenant)
  const [drafts, setDrafts] = useState<Drafts>(saved)
  const dirty = STAFF_NOTICE_KEYS.some((k) => own(k, drafts[k]) !== own(k, saved[k]))
  const invalid = STAFF_NOTICE_KEYS.some(
    (k) => unknownStaffNoticeVariables(k, drafts[k]).length > 0,
  )

  // Si otro usuario cambia los textos y aquí no hay edición en curso, se refleja el valor nuevo
  // (solo cuando cambia el tenant: «Personalizar» no debe deshacerse solo).
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty
  const seen = useRef(tenant)
  useEffect(() => {
    if (seen.current === tenant) return
    seen.current = tenant
    if (!dirtyRef.current) setDrafts(toDrafts(tenant))
  }, [tenant])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!dirty || invalid) return
    update.mutate(
      { settings: { notifications: { staff_texts: toPayload(drafts) } } },
      { onSuccess: (t) => setDrafts(toDrafts(t)) },
    )
  }

  return (
    <form onSubmit={submit} noValidate>
      <fieldset disabled={!canManage} className="min-w-0">
        <SettingsSection
          title="Textos de los avisos"
          description="Lo que dice cada aviso que recibe tu equipo. Si no escribes uno propio, sale el de siempre. Con la API oficial de Meta, los avisos van con la plantilla aprobada; estos textos aplican a los números conectados por QR."
          readOnly={!canManage}
          contentClassName="grid gap-4"
        >
          {STAFF_NOTICE_KEYS.map((k) => (
            <StaffNoticeField
              key={k}
              noticeKey={k}
              value={drafts[k]}
              onChange={(v) => setDrafts((d) => ({ ...d, [k]: v }))}
              disabled={!canManage}
            />
          ))}
        </SettingsSection>
      </fieldset>
      {canManage && (
        <SaveBar
          visible={dirty}
          saving={update.isPending}
          onDiscard={() => setDrafts(saved)}
          label={invalid ? 'Revisa las variables marcadas' : undefined}
        />
      )}
    </form>
  )
}
