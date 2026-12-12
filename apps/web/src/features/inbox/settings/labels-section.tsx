import {
  INBOX_LABEL_COLORS,
  type InboxLabel,
  type InboxLabelColor,
  inboxLabelSchema,
} from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Tags, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { SettingsSection } from '@/features/settings/components/settings-section'
import { api } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import { LABEL_COLOR_NAMES, LabelDot, labelColor } from '../components/label-dot'
import { inboxKeys } from '../queries'
import { labelsQuery, toolKeys } from '../tools-api'

/*
 * Etiquetas de chat (como WhatsApp Business): nombre y color; se ponen desde el chat y
 * filtran la bandeja. Las edita el admin.
 */

function ColorPicker({
  value,
  onChange,
  disabled,
}: {
  value: InboxLabelColor
  onChange: (c: InboxLabelColor) => void
  disabled?: boolean
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {INBOX_LABEL_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          aria-pressed={value === c}
          aria-label={`Color ${LABEL_COLOR_NAMES[c]?.toLowerCase() ?? c}`}
          disabled={disabled}
          onClick={() => onChange(c)}
          className={cn(
            'size-6 rounded-full outline-none ring-offset-2 ring-offset-card transition-shadow focus-visible:ring-2 focus-visible:ring-ring',
            value === c && 'ring-2 ring-foreground/70',
          )}
          style={{ background: labelColor(c) }}
        />
      ))}
    </div>
  )
}

export function LabelsSection({ canManage }: { canManage: boolean }) {
  const ids = useId()
  const qc = useQueryClient()
  const list = useQuery(labelsQuery())
  const [name, setName] = useState('')
  const [color, setColor] = useState<InboxLabelColor>('blue')
  const [remove, setRemove] = useState<InboxLabel | null>(null)
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: toolKeys.labels() })
    void qc.invalidateQueries({ queryKey: inboxKeys.lists() })
  }
  const create = useMutation({
    mutationFn: () =>
      api.post('/v1/inbox/labels', { name: name.trim(), color }, { schema: inboxLabelSchema }),
    meta: { successMessage: 'Etiqueta creada' },
    onSuccess: () => setName(''),
    onSettled: refresh,
  })
  const update = useMutation({
    mutationFn: (v: { id: string; color: InboxLabelColor }) =>
      api.patch(`/v1/inbox/labels/${v.id}`, { color: v.color }, { schema: inboxLabelSchema }),
    onSettled: refresh,
  })
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/inbox/labels/${id}`),
    meta: { successMessage: 'Etiqueta eliminada' },
    onSettled: () => {
      setRemove(null)
      refresh()
    },
  })
  const items = list.data ?? []

  return (
    <SettingsSection
      title="Etiquetas de chat"
      description="Clasifica los chats (VIP, Seguimiento, Documentos pendientes…) y fíltralos en la bandeja."
      readOnly={!canManage}
    >
      {canManage && (
        <form
          className="mb-4 grid gap-2 rounded-xl border bg-muted/30 p-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim()) create.mutate()
          }}
        >
          <label htmlFor={`${ids}-name`} className="font-medium text-sm">
            Nueva etiqueta
          </label>
          {/* «Crear» va junto al campo (no al pie del bloque, debajo de los colores). */}
          <div className="flex items-start gap-2">
            <Input
              id={`${ids}-name`}
              value={name}
              maxLength={40}
              placeholder="Ej.: Cliente VIP"
              onChange={(e) => setName(e.target.value)}
            />
            <Button type="submit" disabled={!name.trim() || create.isPending}>
              <Plus /> Crear
            </Button>
          </div>
          <ColorPicker value={color} onChange={setColor} />
        </form>
      )}
      {items.length === 0 ? (
        <EmptyState
          icon={Tags}
          title="Aún no hay etiquetas"
          description="Créalas aquí y ponlas a los chats desde su perfil."
        />
      ) : (
        <ul className="grid gap-2">
          {items.map((l) => {
            const entries = tidyEntries([
              canManage && {
                type: 'item',
                id: 'delete',
                icon: <Trash2 />,
                label: 'Eliminar',
                destructive: true,
                onSelect: () => setRemove(l),
              },
            ])
            return (
              <ActionContextMenu key={l.id} entries={entries}>
                <li className="flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3">
                  <LabelDot color={l.color} className="size-3" />
                  <span className="min-w-0 flex-1 truncate font-medium text-sm">{l.name}</span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {l.count} {l.count === 1 ? 'chat' : 'chats'}
                  </span>
                  {canManage && (
                    <ColorPicker
                      value={l.color}
                      disabled={update.isPending}
                      onChange={(c) => update.mutate({ id: l.id, color: c })}
                    />
                  )}
                  <RowActionsMenu
                    entries={entries}
                    label={`Acciones de ${l.name}`}
                    className="-my-1 -mr-2"
                  />
                </li>
              </ActionContextMenu>
            )
          })}
        </ul>
      )}
      <ConfirmDialog
        open={!!remove}
        onOpenChange={(o) => !o && setRemove(null)}
        title={`¿Eliminar la etiqueta «${remove?.name ?? ''}»?`}
        description="Se quita de todos los chats que la tienen. Los chats no se borran."
        confirmLabel="Eliminar"
        destructive
        loading={del.isPending}
        onConfirm={() => remove && del.mutate(remove.id)}
      />
    </SettingsSection>
  )
}
