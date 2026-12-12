import {
  appointmentCalendarQuerySchema,
  appointmentItemSchema,
  appointmentListQuerySchema,
  dashboardReportsQuerySchema,
  dashboardReportsSchema,
  dashboardStatsSchema,
  escalationListItemSchema,
  escalationListQuerySchema,
  inboxCountsQuerySchema,
  inboxCountsSchema,
  inboxItemSchema,
  inboxPageSchema,
  inboxQuerySchema,
  leadBoardQuerySchema,
  leadBoardSchema,
  leadDetailSchema,
  leadListItemSchema,
  leadListQuerySchema,
  ownerListItemSchema,
  ownerListQuerySchema,
  paginatedSchema,
  propertyDetailSchema,
  propertyListItemSchema,
  propertyListQuerySchema,
} from '@inmobiliaria/contracts'
import { z } from 'zod'
import type { StorageService } from '../../integrations/storage'
import type { Scope } from '../../lib/scope'
import * as appointments from '../../modules/appointments/service'
import { getReports } from '../../modules/dashboard/reports'
import { getStats } from '../../modules/dashboard/stats'
import * as escalations from '../../modules/escalations/service'
import * as inbox from '../../modules/inbox/service'
import * as leads from '../../modules/leads/service'
import * as owners from '../../modules/owners/service'
import * as properties from '../../modules/properties/service'

/**
 * Lecturas principales del panel, cada una con el servicio que usa la ruta y el esquema
 * de `packages/contracts` con el que la web valida la respuesta. Es la misma llamada que hace
 * la API (mismos servicios, mismos valores por defecto de la consulta); solo cambia que aquí no
 * hay HTTP. Las que dependen de una fila (detalle) usan la primera de la lista anterior.
 */

const DAY = 86_400_000

export interface CheckContext {
  scope: Scope
  storage: StorageService
  now: Date
  /** Respuesta (ya serializada a JSON) de una comprobación anterior de esta inmobiliaria. */
  sample(name: string): unknown
}

export interface Check {
  /** Nombre del servicio (sale en el informe): `modulo/lectura`. */
  name: string
  schema: z.ZodType
  /** Devuelve null si no hay con qué probarla (p. ej. el detalle de una lista vacía): se omite. */
  call(ctx: CheckContext): Promise<unknown> | null
}

const firstId = (page: unknown): string | null => {
  const items = (page as { items?: { id?: unknown }[] } | undefined)?.items
  const id = items?.[0]?.id
  return typeof id === 'string' ? id : null
}

export const CHECKS: Check[] = [
  {
    name: 'dashboard/stats',
    schema: dashboardStatsSchema,
    call: (c) => getStats(c.scope, 0),
  },
  {
    name: 'dashboard/reports',
    schema: dashboardReportsSchema,
    call: (c) => getReports(c.scope, dashboardReportsQuerySchema.parse({}).period),
  },
  {
    name: 'leads/board',
    schema: leadBoardSchema,
    call: (c) => leads.getBoard(c.scope, leadBoardQuerySchema.parse({})),
  },
  {
    name: 'leads/list',
    schema: paginatedSchema(leadListItemSchema),
    call: (c) => leads.listLeads(c.scope, leadListQuerySchema.parse({})),
  },
  {
    name: 'leads/detail',
    schema: leadDetailSchema,
    call: (c) => {
      const id = firstId(c.sample('leads/list'))
      return id ? leads.getLead(c.scope, id) : null
    },
  },
  {
    name: 'inbox/list',
    schema: inboxPageSchema,
    call: (c) => inbox.listInbox(c.scope, inboxQuerySchema.parse({}), c.now),
  },
  {
    name: 'inbox/counts',
    schema: inboxCountsSchema,
    call: (c) => inbox.inboxCounts(c.scope, inboxCountsQuerySchema.parse({})),
  },
  {
    name: 'inbox/detail',
    schema: inboxItemSchema,
    call: (c) => {
      const id = firstId(c.sample('inbox/list'))
      return id ? inbox.getInboxItem(c.scope, id, c.now) : null
    },
  },
  {
    name: 'appointments/list',
    schema: paginatedSchema(appointmentItemSchema),
    call: (c) => appointments.listAppointments(c.scope, appointmentListQuerySchema.parse({})),
  },
  {
    name: 'appointments/calendar',
    schema: z.object({ items: z.array(appointmentItemSchema) }),
    call: (c) =>
      appointments.calendar(
        c.scope,
        appointmentCalendarQuerySchema.parse({
          from: new Date(c.now.getTime() - 30 * DAY).toISOString(),
          to: new Date(c.now.getTime() + 60 * DAY).toISOString(),
        }),
      ),
  },
  {
    name: 'properties/list',
    schema: paginatedSchema(propertyListItemSchema),
    call: (c) => properties.listProperties(c, c.scope, propertyListQuerySchema.parse({})),
  },
  {
    name: 'properties/detail',
    schema: propertyDetailSchema,
    call: (c) => {
      const id = firstId(c.sample('properties/list'))
      return id ? properties.getProperty(c, c.scope, id) : null
    },
  },
  {
    name: 'escalations/list',
    schema: paginatedSchema(escalationListItemSchema),
    call: (c) => escalations.listEscalations(c.scope, escalationListQuerySchema.parse({})),
  },
  {
    name: 'owners/list',
    schema: paginatedSchema(ownerListItemSchema),
    call: (c) => owners.listOwners(c.scope, ownerListQuerySchema.parse({})),
  },
]
