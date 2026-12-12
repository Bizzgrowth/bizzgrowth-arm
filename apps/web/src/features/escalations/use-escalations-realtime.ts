import { type RealtimeEventData, realtimeEventSchema } from '@inmobiliaria/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useRef } from 'react'
import { useEventBus } from '@/lib/event-bus'
import { ESCALATION_PRIORITY_LABELS, escalationReasonLabel, label } from '@/lib/labels'
import { queryKeys } from '@/lib/query-keys'
import { toast } from '@/lib/toast'

const EVENTS = ['escalation.created', 'escalation.updated'] as const

export type EscalationCreatedData = RealtimeEventData<'escalation.created'>

/**
 * Escalaciones en tiempo real (SSE `GET /v1/events`): cada evento invalida listados, conteos y
 * dashboard; una escalación NUEVA además muestra un toast con acceso directo (como en v1) y se
 * informa a `onCreated` para resaltarla al entrar en la lista.
 */
export function useEscalationsRealtime({
  onCreated,
  toastOnCreate = true,
}: {
  onCreated?: (data: EscalationCreatedData) => void
  toastOnCreate?: boolean
} = {}) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const onCreatedRef = useRef(onCreated)
  onCreatedRef.current = onCreated

  return useEventBus({
    events: EVENTS,
    onEvent: (message) => {
      void qc.invalidateQueries({ queryKey: queryKeys.escalations.all })
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard.all })
      const parsed = realtimeEventSchema.safeParse(message.data)
      if (!parsed.success || parsed.data.type !== 'escalation.created') return
      const data = parsed.data.data
      onCreatedRef.current?.(data)
      if (!toastOnCreate) return
      const show = data.priority === 'normal' ? toast.info : toast.warning
      show(`Nueva escalación ${data.ticketNumber ?? ''}`.trim(), {
        description: `${label(ESCALATION_PRIORITY_LABELS, data.priority)} · ${escalationReasonLabel(data.reason)}`,
        action: {
          label: 'Ver',
          onClick: () => void navigate({ to: '/escalations/$id', params: { id: data.id } }),
        },
      })
    },
  })
}
