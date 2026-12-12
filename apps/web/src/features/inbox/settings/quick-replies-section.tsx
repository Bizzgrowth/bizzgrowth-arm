import { type QuickReply, quickReplyInputSchema, quickReplySchema } from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Trash2, Zap } from 'lucide-react'
import { useId, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { SettingsSection } from '@/features/settings/components/settings-section'
import { api } from '@/lib/api-client'
import { quickRepliesQuery, toolKeys } from '../tools-api'

/*
 * Respuestas rápidas: el admin las crea con un atajo ("/saludo") y variables
 * `{cliente}`, `{asesor}`, `{inmobiliaria}`; en el chat se insertan escribiendo "/".
 */

type Draft = { id?: string; shortcut: string; title: string; body: string }
const EMPTY: Draft = { shortcut: '', title: '', body: '' }

export function QuickRepliesSection({ canManage }: { canManage: boolean }) {
  const ids = useId()
  const qc = useQueryClient()
  const list = useQuery(quickRepliesQuery())
  const [draft, setDraft] = useState<Draft | null>(null)
  const [remove, setRemove] = useState<QuickReply | null>(null)
  const done = () => void qc.invalidateQueries({ queryKey: toolKeys.quickReplies() })
  const save = useMutation({
    mutationFn: (d: Draft) => {
      const body = { shortcut: d.shortcut.replace(/^\//, ''), title: d.title, body: d.body }
      return d.id
        ? api.patch(`/v1/inbox/quick-replies/${d.id}`, body, { schema: quickReplySchema })
        : api.post('/v1/inbox/quick-replies', body, { schema: quickReplySchema })
    },
    meta: { successMessage: 'Respuesta rápida guardada' },
    onSuccess: () => setDraft(null),
    onSettled: done,
  })
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/inbox/quick-replies/${id}`),
    meta: { successMessage: 'Respuesta rápida eliminada' },
    onSettled: () => {
      setRemove(null)
      done()
    },
  })
  const parsed = draft
    ? quickReplyInputSchema.safeParse({ ...draft, shortcut: draft.shortcut.replace(/^\//, '') })
    : null
  const items = list.data ?? []

  return (
    <SettingsSection
      title="Respuestas rápidas"
      description="Escribe «/» en el chat para insertarlas. Variables: {cliente}, {asesor} y {inmobiliaria}."
      readOnly={!canManage}
      actions={
        canManage && !draft ? (
          <Button size="sm" onClick={() => setDraft(EMPTY)}>
            <Plus /> Nueva respuesta
          </Button>
        ) : undefined
      }
    >
      {draft && (
        <div className="mb-4 grid gap-3 rounded-xl border bg-muted/30 p-4">
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <div className="grid gap-1.5">
              <Label htmlFor={`${ids}-sc`}>Atajo</Label>
              <Input
                id={`${ids}-sc`}
                value={draft.shortcut}
                maxLength={25}
                placeholder="/saludo"
                onChange={(e) => setDraft({ ...draft, shortcut: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${ids}-title`}>Título</Label>
              <Input
                id={`${ids}-title`}
                value={draft.title}
                maxLength={60}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${ids}-body`}>Texto</Label>
            <Textarea
              id={`${ids}-body`}
              rows={3}
              maxLength={1000}
              value={draft.body}
              onChange={(e) => setDraft({ ...draft, body: e.target.value })}
              placeholder="Hola {cliente}, soy {asesor} de {inmobiliaria}…"
            />
          </div>
          {parsed && !parsed.success && draft.shortcut && (
            <p className="text-destructive text-xs">{parsed.error.issues[0]?.message}</p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDraft(null)}>
              Cancelar
            </Button>
            <Button
              disabled={!parsed?.success || save.isPending}
              onClick={() => save.mutate(draft)}
            >
              {save.isPending ? 'Guardando…' : 'Guardar'}
            </Button>
          </div>
        </div>
      )}
      {items.length === 0 && !draft ? (
        <EmptyState
          icon={Zap}
          title="Aún no hay respuestas rápidas"
          description="Crea las que más usa tu equipo: saludo, horarios, requisitos para arrendar…"
        />
      ) : (
        <ul className="grid gap-2">
          {items.map((q) => {
            const entries = tidyEntries([
              canManage && {
                type: 'item',
                id: 'edit',
                icon: <Pencil />,
                label: 'Editar',
                onSelect: () => setDraft({ ...q, shortcut: q.shortcut }),
              },
              canManage && { type: 'separator', id: 'sep-delete' },
              canManage && {
                type: 'item',
                id: 'delete',
                icon: <Trash2 />,
                label: 'Eliminar',
                destructive: true,
                onSelect: () => setRemove(q),
              },
            ])
            return (
              <ActionContextMenu key={q.id} entries={entries}>
                <li className="flex items-start gap-3 rounded-xl border bg-card px-4 py-3">
                  <code className="mt-0.5 shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5 font-medium text-primary text-xs">
                    /{q.shortcut}
                  </code>
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <p className="truncate font-medium text-sm">{q.title}</p>
                    <p className="line-clamp-2 break-words text-muted-foreground text-sm">
                      {q.body}
                    </p>
                  </div>
                  <RowActionsMenu
                    entries={entries}
                    label={`Acciones de /${q.shortcut}`}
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
        title={`¿Eliminar /${remove?.shortcut ?? ''}?`}
        description="El equipo ya no podrá insertarla en los chats."
        confirmLabel="Eliminar"
        destructive
        loading={del.isPending}
        onConfirm={() => remove && del.mutate(remove.id)}
      />
    </SettingsSection>
  )
}
