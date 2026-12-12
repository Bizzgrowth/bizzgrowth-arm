import type { AdvisorBlock } from '@inmobiliaria/contracts'
import { CalendarOff, Plus, Trash2 } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useState } from 'react'
import { formatDateTime } from '@/components/shared/formatters'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { TimeField } from '@/components/ui/time-field'
import { listItem } from '@/motion/presets'
import { useAddAdvisorBlock, useDeleteAdvisorBlock } from '../api'
import { todayInBogota } from '../format'

/** Instante de una fecha y hora locales de Bogotá (UTC−5 fija). */
const bogotaIso = (ymd: string, hhmm: string) => new Date(`${ymd}T${hhmm}:00-05:00`).toISOString()

/**
 * Bloqueos del asesor (vacaciones, reuniones, citas médicas): en esas horas el asistente no le
 * agenda visitas. Crear y borrar; aplica al instante.
 */
export function AdvisorBlocks({
  userId,
  blocks,
  canEdit,
}: {
  userId: string | 'me'
  blocks: AdvisorBlock[]
  canEdit: boolean
}) {
  const add = useAddAdvisorBlock(userId)
  const remove = useDeleteAdvisorBlock(userId)
  const today = todayInBogota()
  const [from, setFrom] = useState<string | undefined>(today)
  const [fromTime, setFromTime] = useState('08:00')
  const [to, setTo] = useState<string | undefined>(today)
  const [toTime, setToTime] = useState('18:00')
  const [note, setNote] = useState('')
  const [adding, setAdding] = useState(false)

  const startsAt = from ? bogotaIso(from, fromTime) : null
  const endsAt = to ? bogotaIso(to, toTime) : null
  const invalid = !startsAt || !endsAt || endsAt <= startsAt

  const submit = () => {
    if (!startsAt || !endsAt || invalid) return
    add.mutate(
      { startsAt, endsAt, note: note.trim() || null },
      {
        onSuccess: () => {
          setNote('')
          setAdding(false)
        },
      },
    )
  }

  return (
    <div className="grid gap-3">
      {blocks.length === 0 ? (
        <p className="text-muted-foreground text-sm">Sin bloqueos próximos.</p>
      ) : (
        <ul className="grid gap-2" aria-label="Bloqueos del asesor">
          <AnimatePresence initial={false}>
            {blocks.map((b) => {
              const entries = tidyEntries([
                canEdit && {
                  type: 'item',
                  id: 'remove',
                  icon: <Trash2 />,
                  label: 'Quitar bloqueo',
                  destructive: true,
                  disabled: remove.isPending && remove.variables === b.id,
                  onSelect: () => remove.mutate(b.id),
                },
              ])
              return (
                <ActionContextMenu key={b.id} entries={entries}>
                  <m.li
                    layout
                    variants={listItem}
                    initial="hidden"
                    animate="visible"
                    exit="exit"
                    className="flex items-center gap-3 rounded-xl border p-3"
                  >
                    <CalendarOff
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <p className="text-sm">
                        {formatDateTime(b.startsAt)} → {formatDateTime(b.endsAt)}
                      </p>
                      {b.note && <p className="truncate text-muted-foreground text-xs">{b.note}</p>}
                    </div>
                    <RowActionsMenu entries={entries} label="Acciones del bloqueo" />
                  </m.li>
                </ActionContextMenu>
              )
            })}
          </AnimatePresence>
        </ul>
      )}

      {canEdit && !adding && (
        <Button variant="outline" size="sm" className="w-fit" onClick={() => setAdding(true)}>
          <Plus />
          Agregar bloqueo
        </Button>
      )}
      {canEdit && adding && (
        <div className="grid gap-3 rounded-xl border bg-muted/30 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Desde">
              <div className="flex gap-2">
                <DateField value={from} onChange={setFrom} min={today} clearable={false} />
                <TimeField
                  value={fromTime}
                  onChange={setFromTime}
                  aria-label="Hora de inicio"
                  className="w-32"
                />
              </div>
            </FormField>
            <FormField label="Hasta">
              <div className="flex gap-2">
                <DateField value={to} onChange={setTo} min={from ?? today} clearable={false} />
                <TimeField
                  value={toTime}
                  onChange={setToTime}
                  aria-label="Hora de fin"
                  className="w-32"
                />
              </div>
            </FormField>
          </div>
          <FormField label="Motivo (opcional)">
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Vacaciones, reunión, capacitación…"
              maxLength={300}
            />
          </FormField>
          {invalid && (
            <p role="alert" className="text-destructive text-xs">
              El fin debe ser posterior al inicio.
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setAdding(false)}>
              Cancelar
            </Button>
            <Button size="sm" onClick={submit} disabled={invalid} loading={add.isPending}>
              Guardar bloqueo
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
