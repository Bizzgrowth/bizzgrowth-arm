import { LEAD_NOTE_MAX, type LeadNote } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { NotebookPen, Trash2 } from 'lucide-react'
import { type KeyboardEvent, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { useSession } from '@/features/auth/session'
import { usePermissions } from '@/features/auth/use-permissions'
import { formatDateTime, formatRelative } from '@/features/properties/format'
import { initials } from '@/lib/utils'
import { leadNotesQuery, useAddLeadNote, useDeleteLeadNote } from '../notes-api'

/*
 * Notas del equipo de un lead: cada una con quién la escribió y cuándo (la fecha completa
 * en el tooltip). Quien puede escribir (`leads:write`) agrega; borra su autor o un administrador
 * (la API lo vuelve a validar). Aparte del campo libre «nota general» del perfil.
 */
export function LeadTeamNotesCard({ leadId, canWrite }: { leadId: string; canWrite: boolean }) {
  const notes = useQuery(leadNotesQuery(leadId))
  const add = useAddLeadNote(leadId)
  const remove = useDeleteLeadNote(leadId)
  const { isAdmin } = usePermissions()
  const me = useSession()?.user.id
  const [draft, setDraft] = useState('')
  const [deleting, setDeleting] = useState<LeadNote | null>(null)

  const submit = () => {
    const body = draft.trim()
    if (!body || add.isPending) return
    add.mutate({ body }, { onSuccess: () => setDraft('') })
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      submit()
    }
  }

  const items = notes.data ?? []
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <NotebookPen className="size-4 text-muted-foreground" aria-hidden="true" />
          Notas del equipo
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        {canWrite && (
          <div className="grid gap-2">
            <Textarea
              aria-label="Nueva nota"
              value={draft}
              maxLength={LEAD_NOTE_MAX}
              rows={3}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder="Escribe lo que el equipo debe saber…"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground text-xs tabular-nums">
                {draft.length.toLocaleString('es-CO')}/{LEAD_NOTE_MAX.toLocaleString('es-CO')}
              </span>
              <Button size="sm" onClick={submit} loading={add.isPending} disabled={!draft.trim()}>
                Agregar nota
              </Button>
            </div>
          </div>
        )}

        {notes.isPending ? (
          <div className="grid gap-3" aria-busy="true">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : notes.isError ? (
          <p className="text-destructive text-sm">No se pudieron cargar las notas.</p>
        ) : items.length === 0 ? (
          <p className="text-muted-foreground text-sm">Aún no hay notas del equipo.</p>
        ) : (
          <ul className="grid gap-3">
            {items.map((n) => {
              const entries = tidyEntries([
                canWrite &&
                  (isAdmin || n.authorId === me) && {
                    type: 'item',
                    id: 'delete',
                    icon: <Trash2 />,
                    label: 'Eliminar',
                    destructive: true,
                    onSelect: () => setDeleting(n),
                  },
              ])
              return (
                <ActionContextMenu key={n.id} entries={entries}>
                  <li className="group flex items-start gap-3">
                    <Avatar className="mt-0.5 size-7 shrink-0">
                      {n.authorAvatarUrl && <AvatarImage src={n.authorAvatarUrl} alt="" />}
                      <AvatarFallback className="text-[0.625rem]">
                        {initials(n.authorName)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <p className="flex flex-wrap items-baseline gap-x-2 text-xs">
                        <span className="font-medium text-sm">{n.authorName}</span>
                        <time
                          dateTime={n.createdAt}
                          title={formatDateTime(n.createdAt)}
                          className="text-muted-foreground tabular-nums"
                        >
                          {formatRelative(n.createdAt)} · {formatDateTime(n.createdAt)}
                        </time>
                      </p>
                      <p className="whitespace-pre-wrap break-words text-sm">{n.body}</p>
                    </div>
                    <RowActionsMenu
                      entries={entries}
                      label={`Acciones de la nota de ${n.authorName}`}
                      className="-my-0.5"
                    />
                  </li>
                </ActionContextMenu>
              )
            })}
          </ul>
        )}
      </CardContent>

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        destructive
        title="¿Eliminar esta nota?"
        description="Se borra para todo el equipo. Esta acción no se puede deshacer."
        confirmLabel="Eliminar"
        loading={remove.isPending}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting.id, { onSettled: () => setDeleting(null) })
        }}
      />
    </Card>
  )
}
