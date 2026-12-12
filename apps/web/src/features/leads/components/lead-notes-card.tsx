import type { LeadDetail } from '@inmobiliaria/contracts'
import { Pencil } from 'lucide-react'
import { useState } from 'react'
import { ChipInput } from '@/components/shared/chip-input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { useUpdateLead } from '../mutations'

const NOTES_MAX = 10_000

/** Etiquetas y notas internas, editables en línea por quien tiene `leads:write`. */
export function LeadNotesCard({ lead, canWrite }: { lead: LeadDetail; canWrite: boolean }) {
  const update = useUpdateLead(lead.id)
  const [editing, setEditing] = useState(false)
  const [tags, setTags] = useState(lead.tags)
  const [notes, setNotes] = useState(lead.notes ?? '')

  const start = () => {
    setTags(lead.tags)
    setNotes(lead.notes ?? '')
    setEditing(true)
  }

  const save = () => {
    update.mutate(
      { patch: { tags, notes: notes.trim() || null } },
      { onSuccess: () => setEditing(false) },
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Etiquetas y nota general</CardTitle>
        {canWrite && !editing && (
          <CardAction>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={start}
              aria-label="Editar etiquetas y nota general"
            >
              <Pencil />
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="grid gap-4">
        {editing ? (
          <>
            <ChipInput
              value={tags}
              onChange={setTags}
              maxItems={30}
              maxLength={40}
              label="etiqueta"
            />
            <div className="grid gap-1.5">
              <Textarea
                aria-label="Nota general"
                value={notes}
                maxLength={NOTES_MAX}
                rows={4}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Lo que el equipo debe saber de este cliente…"
              />
              <p className="text-right text-muted-foreground text-xs tabular-nums">
                {notes.length.toLocaleString('es-CO')}/{NOTES_MAX.toLocaleString('es-CO')}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setEditing(false)}>
                Cancelar
              </Button>
              <Button size="sm" onClick={save} loading={update.isPending}>
                Guardar
              </Button>
            </div>
          </>
        ) : (
          <>
            {lead.tags.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {lead.tags.map((t) => (
                  <Badge key={t} variant="outline">
                    {t}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">Sin etiquetas.</p>
            )}
            <p className="whitespace-pre-wrap text-sm">
              {lead.notes || <span className="text-muted-foreground">Sin nota general.</span>}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
