import { type InboxSettings, inboxSettingsSchema } from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SettingsSection, TabSkeleton } from '@/features/settings/components/settings-section'
import { api } from '@/lib/api-client'
import { inboxSettingsQuery, toolKeys } from '../tools-api'

/*
 * Límites del anti-spam, editables por el admin: protegen la línea de WhatsApp de un
 * bloqueo por "spam" (sobre todo la vía por QR).
 */

type Key = keyof Omit<InboxSettings, 'updatedAt'>

const FIELDS: { key: Key; label: string; hint: string; min: number; max: number }[] = [
  {
    key: 'newChatsPerDay',
    label: 'Chats nuevos por línea al día (QR)',
    hint: 'Cuántos clientes que no han escrito puede contactar una línea por QR en 24 h.',
    min: 1,
    max: 200,
  },
  {
    key: 'unansweredMax',
    label: 'Mensajes en un chat nuevo sin respuesta',
    hint: 'Cuántos mensajes puede enviar un asesor antes de que el cliente conteste.',
    min: 1,
    max: 5,
  },
  {
    key: 'proactiveMaxPer24h',
    label: 'Mensajes sin respuesta por cliente en 24 h',
    hint: 'Reaperturas y avisos a un mismo cliente que no ha escrito (no cuenta las respuestas).',
    min: 1,
    max: 10,
  },
]

export function LimitsSection({ canManage }: { canManage: boolean }) {
  const ids = useId()
  const qc = useQueryClient()
  const q = useQuery(inboxSettingsQuery())
  const [form, setForm] = useState<Record<Key, string> | null>(null)
  useEffect(() => {
    if (q.data && !form) {
      setForm({
        newChatsPerDay: String(q.data.newChatsPerDay),
        unansweredMax: String(q.data.unansweredMax),
        proactiveMaxPer24h: String(q.data.proactiveMaxPer24h),
      })
    }
  }, [q.data, form])
  const save = useMutation({
    mutationFn: (v: Record<Key, number>) =>
      api.patch('/v1/inbox/settings', v, { schema: inboxSettingsSchema }),
    meta: { successMessage: 'Límites guardados' },
    onSuccess: (data) => qc.setQueryData(toolKeys.settings(), data),
  })
  if (!q.data || !form) return <TabSkeleton />
  const values = Object.fromEntries(FIELDS.map((f) => [f.key, Number(form[f.key])])) as Record<
    Key,
    number
  >
  const invalid = FIELDS.some(
    (f) => !Number.isInteger(values[f.key]) || values[f.key] < f.min || values[f.key] > f.max,
  )
  const dirty = FIELDS.some((f) => values[f.key] !== q.data[f.key])

  return (
    <SettingsSection
      title="Límites contra spam"
      description="Protegen tu número de WhatsApp: WhatsApp puede bloquear una línea que escribe a muchos clientes que no han respondido."
      readOnly={!canManage}
    >
      {/* Un límite por fila (etiqueta y ayuda a la izquierda, número angosto a la derecha,
          alineados por arriba). En tres columnas las etiquetas largas partían en dos líneas y
          bajaban su campo frente a los vecinos. */}
      <div className="grid gap-4">
        {FIELDS.map((f) => (
          <div key={f.key} className="flex items-start justify-between gap-4">
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor={`${ids}-${f.key}`} className="leading-snug">
                {f.label}
              </Label>
              <p id={`${ids}-${f.key}-hint`} className="text-muted-foreground text-xs">
                {f.hint} ({f.min}–{f.max})
              </p>
            </div>
            <Input
              id={`${ids}-${f.key}`}
              type="number"
              inputMode="numeric"
              min={f.min}
              max={f.max}
              className="w-24 shrink-0 tabular-nums"
              disabled={!canManage}
              value={form[f.key]}
              onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
              aria-describedby={`${ids}-${f.key}-hint`}
            />
          </div>
        ))}
      </div>
      {canManage && (
        <div className="mt-4 flex justify-end">
          <Button
            disabled={!dirty || invalid || save.isPending}
            onClick={() => save.mutate(values)}
          >
            {save.isPending ? 'Guardando…' : 'Guardar límites'}
          </Button>
        </div>
      )}
    </SettingsSection>
  )
}
