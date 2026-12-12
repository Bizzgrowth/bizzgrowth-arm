import {
  appointmentApprovalSchema,
  appointmentCalendarQuerySchema,
  appointmentCancelSchema,
  appointmentCompleteSchema,
  appointmentCreateSchema,
  appointmentEscalateSchema,
  appointmentListQuerySchema,
  appointmentRescheduleSchema,
  appointmentSeenInputSchema,
  appointmentUpdateSchema,
  freeSlotsQuerySchema,
  idParamSchema,
  ok,
  ownerAvailabilityQuerySchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import { hideLeadPhotos } from '../inbox/hide-lead-photos'
import { propertyOwnerAvailability } from '../owners/service'
import * as agendaService from './agenda-service'
import { appointmentReminders } from './reminders-service'
import * as service from './service'
import { markAppointmentsSeen, unseenAppointments } from './unseen'

/**
 * `/v1/appointments` — lectura: cualquier rol del tenant; escritura: `appointments:write`
 * (admin, agent). `skipOwnerApproval`: solo admin. Rutas literales antes de `/:id`.
 */
export function appointmentsRoutes() {
  const r = new Hono<AppEnv>()
  const id = validate('param', idParamSchema)
  // Foto del lead: solo para quien ve los contactos (nunca solo lectura ni API keys).
  r.use(hideLeadPhotos())

  r.get('/', validate('query', appointmentListQuerySchema), async (c) =>
    c.json(ok(await service.listAppointments(scopeOf(c), c.req.valid('query')))),
  )

  r.get('/calendar', validate('query', appointmentCalendarQuerySchema), async (c) =>
    c.json(ok(await service.calendar(scopeOf(c), c.req.valid('query')))),
  )

  // Alias (5.7): misma implementación que GET /v1/properties/:id/owner-availability (owners).
  r.get('/owner-availability', validate('query', ownerAvailabilityQuerySchema), async (c) =>
    c.json(ok(await propertyOwnerAvailability(scopeOf(c), c.req.valid('query').propertyId))),
  )

  // cupos libres (misma regla que el asistente).
  r.get('/free-slots', validate('query', freeSlotsQuerySchema), async (c) =>
    c.json(ok(await agendaService.freeSlots(scopeOf(c), c.req.valid('query')))),
  )

  // citas nuevas de quien consulta (contador del menú) y su marca «visto hasta».
  r.get('/unseen', async (c) => c.json(ok(await unseenAppointments(scopeOf(c)))))

  r.post('/seen', validate('json', appointmentSeenInputSchema), async (c) =>
    c.json(ok(await markAppointmentsSeen(scopeOf(c), c.req.valid('json')))),
  )

  r.post('/', validate('json', appointmentCreateSchema), async (c) => {
    const result = await service.createAppointment(scopeOf(c), c.req.valid('json'))
    return c.json(ok(result), result.deduplicated ? 200 : 201)
  })

  r.get('/:id', id, async (c) =>
    c.json(ok(await service.getAppointment(scopeOf(c), c.req.valid('param').id))),
  )

  // plan de recordatorios (confirmación y final) con el nodo publicado.
  r.get('/:id/reminders', id, async (c) =>
    c.json(ok(await appointmentReminders(scopeOf(c), c.req.valid('param').id))),
  )

  r.patch('/:id', id, validate('json', appointmentUpdateSchema), async (c) =>
    c.json(
      ok(await service.updateAppointment(scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
    ),
  )

  r.post('/:id/confirm', id, async (c) =>
    c.json(ok(await service.confirmAppointment(scopeOf(c), c.req.valid('param').id))),
  )

  r.post('/:id/complete', id, validate('json', appointmentCompleteSchema), async (c) =>
    c.json(
      ok(
        await service.completeAppointment(scopeOf(c), c.req.valid('param').id, c.req.valid('json')),
      ),
    ),
  )

  r.post('/:id/no-show', id, async (c) =>
    c.json(ok(await service.noShowAppointment(scopeOf(c), c.req.valid('param').id))),
  )

  r.post('/:id/cancel', id, validate('json', appointmentCancelSchema), async (c) =>
    c.json(
      ok(await service.cancelAppointment(scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
    ),
  )

  r.post('/:id/escalate', id, validate('json', appointmentEscalateSchema), async (c) =>
    c.json(
      ok(
        await service.escalateAppointment(scopeOf(c), c.req.valid('param').id, c.req.valid('json')),
      ),
    ),
  )

  r.post('/:id/reschedule', id, validate('json', appointmentRescheduleSchema), async (c) =>
    c.json(
      ok(
        await agendaService.rescheduleFromPanel(
          scopeOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      ),
    ),
  )

  r.post('/:id/approval', id, validate('json', appointmentApprovalSchema), async (c) =>
    c.json(
      ok(await service.approvalDecision(scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
    ),
  )

  return r
}
