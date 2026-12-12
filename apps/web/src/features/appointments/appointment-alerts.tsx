import type { AppointmentUnseen } from '@inmobiliaria/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouterState } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { usePermissions } from '@/features/auth/use-permissions'
import { useEventBus } from '@/lib/event-bus'
import { queryKeys } from '@/lib/query-keys'
import { usePageVisible } from '@/lib/use-page-visible'
import { addAppointmentMarks, clearAppointmentMarks } from './new-marks'
import {
  appointmentUnseenKey,
  appointmentUnseenQuery,
  createdToastText,
  EMPTY_UNSEEN,
  markAppointmentsSeen,
} from './unseen'

/*
 * Aviso de citas nuevas en TODO el panel, montado una vez en el marco de la app:
 *  - mantiene al día el contador de «Citas» del menú (`/v1/appointments/unseen`, por persona):
 *    cada `appointment.created|updated` del bus lo vuelve a pedir AL INSTANTE, también con la
 *    pestaña oculta (sin temporizadores: Chrome los retrasa en segundo plano);
 *  - al estar en Citas con la pestaña a la vista, pasa lo nuevo a las marcas «Nueva» de las
 *    tarjetas y adelanta la marca «visto hasta» del servidor (el contador queda en 0);
 *  - estando en otra pantalla, una cita CREADA por otro da un aviso agrupado («Nueva cita
 *    agendada por el Empleado IA»). Sin sonido: el sonido es solo de mensajes.
 * Sin `appointments:read` no hay suscripción, ni consultas, ni avisos.
 */

const EVENTS = ['appointment.created', 'appointment.updated']

export const inAppointments = (pathname: string) =>
  pathname === '/appointments' || pathname.startsWith('/appointments/')

function useToastNewOnes(data: AppointmentUnseen | undefined, quiet: boolean) {
  const known = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!data) return
    const ids = new Set(data.items.map((i) => i.id))
    const before = known.current
    known.current = before ? new Set([...before, ...ids]) : ids
    // La primera carga no avisa: solo lo que llega en vivo después.
    if (!before || quiet) return
    const fresh = data.items.filter((i) => i.kind === 'created' && !before.has(i.id))
    if (fresh.length === 0) return
    void import('@/lib/toast').then(({ toast }) => {
      for (const item of fresh) toast.info(createdToastText(item))
    })
  }, [data, quiet])
}

export function AppointmentAlerts() {
  const qc = useQueryClient()
  const { can } = usePermissions()
  const allowed = can('appointments:read')
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const onPage = inAppointments(pathname)
  const visible = usePageVisible()
  const unseen = useQuery(appointmentUnseenQuery(allowed))
  const data = unseen.data

  useToastNewOnes(allowed ? data : undefined, onPage)

  // Al salir de Citas se acaba la visita: las tarjetas dejan de marcar «Nueva».
  useEffect(() => {
    if (!onPage) clearAppointmentMarks()
  }, [onPage])

  // En Citas y a la vista: lo nuevo pasa a las tarjetas y el contador vuelve a 0.
  useEffect(() => {
    if (!allowed || !onPage || !visible || !data?.latestAt || data.count === 0) return
    addAppointmentMarks(data.items)
    qc.setQueryData(appointmentUnseenKey, EMPTY_UNSEEN)
    markAppointmentsSeen(data.latestAt).catch(
      () => void qc.invalidateQueries({ queryKey: appointmentUnseenKey }),
    )
  }, [allowed, onPage, visible, data, qc])

  const refresh = () => void qc.invalidateQueries({ queryKey: queryKeys.appointments.all })
  useEventBus({
    enabled: allowed,
    // Sigue escuchando con la pestaña oculta: el contador se ve al volver, ya al día.
    background: true,
    events: EVENTS,
    onEvent: refresh,
    onReconnect: refresh,
  })

  return null
}
