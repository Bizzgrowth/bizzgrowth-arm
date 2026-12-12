import {
  agendaPreviewQuerySchema,
  idParamSchema,
  ok,
  propertyVisitScheduleInputSchema,
  specialDateInputSchema,
  specialDateParamSchema,
  specialDatesQuerySchema,
  visitScheduleInputSchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import { agendaPreview } from './preview'
import * as specialDates from './special-dates'
import * as schedules from './visit-schedules'

/**
 * Agenda configurable: `/v1/agenda/*` y `PUT /v1/properties/:id/visit-schedule`. Los
 * permisos los aplica `authorizeRoute` según `route-policies.ts` (horarios de visita:
 * `properties:read|write`; fechas especiales: lectura `appointments:read`, escritura
 * `settings:manage`; vista combinada: `appointments:read`).
 */
export function agendaRoutes() {
  const r = new Hono<AppEnv>()
  const id = validate('param', idParamSchema)
  const date = validate('param', specialDateParamSchema)

  r.get('/agenda/visit-schedules', async (c) =>
    c.json(ok(await schedules.listVisitSchedules(scopeOf(c)))),
  )
  r.post('/agenda/visit-schedules', validate('json', visitScheduleInputSchema), async (c) =>
    c.json(ok(await schedules.createVisitSchedule(scopeOf(c), c.req.valid('json'))), 201),
  )
  r.put('/agenda/visit-schedules/:id', id, validate('json', visitScheduleInputSchema), async (c) =>
    c.json(
      ok(
        await schedules.updateVisitSchedule(
          scopeOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      ),
    ),
  )
  r.delete('/agenda/visit-schedules/:id', id, async (c) =>
    c.json(ok(await schedules.deleteVisitSchedule(scopeOf(c), c.req.valid('param').id))),
  )
  r.put(
    '/properties/:id/visit-schedule',
    id,
    validate('json', propertyVisitScheduleInputSchema),
    async (c) =>
      c.json(
        ok(
          await schedules.setPropertyVisitSchedule(
            scopeOf(c),
            c.req.valid('param').id,
            c.req.valid('json').visitScheduleId,
          ),
        ),
      ),
  )

  r.get('/agenda/special-dates', validate('query', specialDatesQuerySchema), async (c) =>
    c.json(ok(await specialDates.listSpecialDates(scopeOf(c), c.req.valid('query')))),
  )
  r.put('/agenda/special-dates/:date', date, validate('json', specialDateInputSchema), async (c) =>
    c.json(
      ok(
        await specialDates.putSpecialDate(
          scopeOf(c),
          c.req.valid('param').date,
          c.req.valid('json'),
        ),
      ),
    ),
  )
  r.delete('/agenda/special-dates/:date', date, async (c) =>
    c.json(ok(await specialDates.deleteSpecialDate(scopeOf(c), c.req.valid('param').date))),
  )

  r.get('/agenda/preview', validate('query', agendaPreviewQuerySchema), async (c) =>
    c.json(ok(await agendaPreview(scopeOf(c), c.req.valid('query')))),
  )
  return r
}
