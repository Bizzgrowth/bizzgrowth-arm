import {
  agendaPreviewQuerySchema,
  agendaPreviewSchema,
  propertyVisitScheduleInputSchema,
  propertyVisitScheduleSchema,
  specialDateInputSchema,
  specialDateSchema,
  specialDatesQuerySchema,
  visitScheduleInputSchema,
  visitScheduleSchema,
} from '../agenda'
import { advisorBlockInputSchema, advisorBlockSchema } from '../appointment-slots'
import { created, defineRoutes, deleted, items, json } from './types'

/** agenda configurable (horarios de visita, fechas especiales, vista combinada). */
export const AGENDA_ROUTE_IO = defineRoutes({
  'GET /v1/agenda/visit-schedules': { response: items(visitScheduleSchema) },
  'POST /v1/agenda/visit-schedules': {
    body: visitScheduleInputSchema,
    response: created(visitScheduleSchema),
  },
  'PUT /v1/agenda/visit-schedules/:id': {
    body: visitScheduleInputSchema,
    response: json(visitScheduleSchema),
  },
  'DELETE /v1/agenda/visit-schedules/:id': { response: deleted },
  'PUT /v1/properties/:id/visit-schedule': {
    body: propertyVisitScheduleInputSchema,
    response: json(propertyVisitScheduleSchema),
  },
  'GET /v1/agenda/special-dates': {
    query: specialDatesQuerySchema,
    response: items(specialDateSchema),
  },
  'PUT /v1/agenda/special-dates/:date': {
    body: specialDateInputSchema,
    response: json(specialDateSchema),
  },
  'DELETE /v1/agenda/special-dates/:date': { response: deleted },
  'GET /v1/agenda/preview': {
    query: agendaPreviewQuerySchema,
    response: json(agendaPreviewSchema),
  },
  // Bloqueos propios del asesor (vacaciones, reuniones) desde su perfil.
  'POST /v1/profile/blocks': {
    body: advisorBlockInputSchema,
    response: created(advisorBlockSchema),
  },
  'DELETE /v1/profile/blocks/:blockId': { response: deleted },
})
