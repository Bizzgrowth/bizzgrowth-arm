/**
 * Casos medidos: cada uno llama al MISMO servicio que usa la ruta HTTP (así las consultas son
 * exactamente las de la API). `modo` dice en qué contexto se repiten con EXPLAIN:
 * `tenant` = app_user + GUC del tenant (RLS), `public` = SET LOCAL ROLE app_public.
 */
import {
  appointmentCalendarQuerySchema,
  appointmentListQuerySchema,
  auditLogListQuerySchema,
  consentListQuerySchema,
  dataRequestListQuerySchema,
  escalationListQuerySchema,
  leadBoardQuerySchema,
  leadListQuerySchema,
  messageListQuerySchema,
  ownerListQuerySchema,
  portalPropertyQuerySchema,
  processLogQuerySchema,
  propertyListQuerySchema,
  publicPropertyQuerySchema,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { withTenant } from '../../apps/api/src/db/tenant'
import { calendar, listAppointments } from '../../apps/api/src/modules/appointments/service'
import { listAuditLog } from '../../apps/api/src/modules/audit/service'
import { listConsents } from '../../apps/api/src/modules/consents/service'
import { getStats } from '../../apps/api/src/modules/dashboard/stats'
import { listRequests } from '../../apps/api/src/modules/data-rights/requests'
import { listEscalations } from '../../apps/api/src/modules/escalations/service'
import { getBoard, listLeads } from '../../apps/api/src/modules/leads/service'
import { listLeadConversations, listMessages } from '../../apps/api/src/modules/leads/service/conversations'
import { findLeadByIdentity } from '../../apps/api/src/modules/messaging/store'
import { processLogs, toolHealth } from '../../apps/api/src/modules/monitor/service'
import { listOwners } from '../../apps/api/src/modules/owners/service'
import { listProperties } from '../../apps/api/src/modules/properties/service'
import { listPortal, portalHighlights, portalMap } from '../../apps/api/src/modules/public/portal'
import {
  getProperty as getPublicProperty,
  listProperties as listPublicProperties,
} from '../../apps/api/src/modules/public/service'
import type { Conexiones } from './contexto'
import { referencia, scopeDe } from './contexto'
import { uid } from './entorno'

export interface Caso {
  nombre: string
  grupo: 'panel' | 'portal' | 'asistente'
  modo: 'tenant' | 'public'
  /** Inmobiliaria del contexto (1 = grande). */
  t: number
  correr: () => Promise<unknown>
}

/** Datos de la base que los casos necesitan (un teléfono real, una propiedad publicada…). */
export async function datosDeReferencia(cx: Conexiones) {
  const grande = referencia(1)
  const [lead] = await cx.admin.client<{ phone: string }[]>`
    select phone from public.leads where tenant_id = ${grande.tenantId} and channel = 'whatsapp'
    order by created_at desc limit 1 offset 5000`
  const [prop] = await cx.admin.client<{ id: string }[]>`
    select id from public.public_catalog_properties where tenant_id = ${grande.tenantId}
    order by created_at desc limit 1 offset 1000`
  if (!lead || !prop) throw new Error('La base de carga no tiene datos: corre generar.ts primero')
  return { telefono: lead.phone, propiedadPublica: prop.id }
}

export function casos(cx: Conexiones, ref: Awaited<ReturnType<typeof datosDeReferencia>>): Caso[] {
  const s1 = scopeDe(cx, 1)
  const s77 = scopeDe(cx, 77)
  // CARGA_SIN_CACHE=1 mide en frío (cachés de facetas y del dashboard apagadas).
  const sinCache = process.env.CARGA_SIN_CACHE === '1'
  const deps = {
    dbs: cx.dbs,
    data: cx.data,
    storage: { urlFor: (k: string) => `/media/${k}` },
    env: { PUBLIC_FACETS_CACHE_SECONDS: sinCache ? 0 : 300 },
  } as never
  const ttlDashboard = sinCache ? 0 : 30
  const monitorDeps = {
    env: { AI_SERVICE_URL: 'http://127.0.0.1:9' },
    data: cx.data,
    ping: async () => {},
  } as never
  const lq = (q: object) => leadListQuerySchema.parse(q)
  const pq = (q: object) => propertyListQuerySchema.parse(q)
  const now = Date.now()
  const iso = (dias: number) => new Date(now + dias * 86_400_000).toISOString()
  const grande = referencia(1)
  const panel = (nombre: string, correr: () => Promise<unknown>, t = 1): Caso => ({
    nombre,
    grupo: 'panel',
    modo: 'tenant',
    t,
    correr,
  })
  const portal = (nombre: string, correr: () => Promise<unknown>): Caso => ({
    nombre,
    grupo: 'portal',
    modo: 'public',
    t: 1,
    correr,
  })
  return [
    panel('leads: lista (último contacto)', () => listLeads(s1, lq({}))),
    panel('leads: lista mediana', () => listLeads(s77, lq({})), 77),
    panel('leads: página 2000', () => listLeads(s1, lq({ page: 2000 }))),
    panel('leads: por estado', () => listLeads(s1, lq({ status: 'negotiating' }))),
    panel('leads: asignados a mí', () => listLeads(s1, lq({ assignedTo: 'me' }))),
    panel('leads: más recientes', () => listLeads(s1, lq({ sort: 'createdAt' }))),
    panel('leads: búsqueda nombre', () => listLeads(s1, lq({ search: 'valentina castro' }))),
    panel('leads: búsqueda teléfono', () => listLeads(s1, lq({ search: '300012' }))),
    panel('leads: tablero', () => getBoard(s1, leadBoardQuerySchema.parse({}))),
    panel('leads: tablero con búsqueda', () => getBoard(s1, leadBoardQuerySchema.parse({ search: 'gómez' }))),
    panel('propiedades: lista', () => listProperties(deps, s1, pq({}))),
    panel('propiedades: página 1000', () => listProperties(deps, s1, pq({ page: 1000 }))),
    panel('propiedades: filtros', () =>
      listProperties(deps, s1, pq({ status: 'active', operationType: 'sale', city: 'bogota', bedroomsMin: 2 })),
    ),
    panel('propiedades: búsqueda', () => listProperties(deps, s1, pq({ search: 'chapinero' }))),
    panel('propietarios: lista', () => listOwners(s1, ownerListQuerySchema.parse({}))),
    panel('propietarios: búsqueda', () => listOwners(s1, ownerListQuerySchema.parse({ search: 'restrepo' }))),
    panel('citas: lista', () => listAppointments(s1, appointmentListQuerySchema.parse({}))),
    panel('citas: calendario 1 mes', () =>
      calendar(s1, appointmentCalendarQuerySchema.parse({ from: iso(-7), to: iso(23) })),
    ),
    panel('escalaciones: lista', () => listEscalations(s1, escalationListQuerySchema.parse({}))),
    panel('escalaciones: abiertas', () =>
      listEscalations(s1, escalationListQuerySchema.parse({ status: 'open,in_progress' })),
    ),
    panel('conversaciones del lead', () => listLeadConversations(s1, uid('l', 1))),
    panel('mensajes (conversación larga)', () =>
      listMessages(s1, uid('c', 1), messageListQuerySchema.parse({})),
    ),
    panel('monitor: registros', () => processLogs(s1, processLogQuerySchema.parse({}))),
    panel('monitor: salud', () => toolHealth(monitorDeps, s1)),
    panel('dashboard: estadísticas', () => getStats(s1, ttlDashboard)),
    panel('dashboard: estadísticas mediana', () => getStats(s77, ttlDashboard), 77),
    panel('auditoría: lista', () => listAuditLog(s1, auditLogListQuerySchema.parse({}))),
    panel('titulares: solicitudes', () => listRequests(s1, dataRequestListQuerySchema.parse({}))),
    panel('consentimientos: lista', () => listConsents(s1, consentListQuerySchema.parse({}))),
    portal('portal: lista', () => listPortal(deps, portalPropertyQuerySchema.parse({}))),
    portal('portal: filtros', () =>
      listPortal(deps, portalPropertyQuerySchema.parse({ operationType: 'rent', city: 'medellin', bedroomsMin: 2 })),
    ),
    portal('portal: búsqueda', () => listPortal(deps, portalPropertyQuerySchema.parse({ search: 'poblado' }))),
    portal('portal: página 300', () => listPortal(deps, portalPropertyQuerySchema.parse({ page: 300 }))),
    portal('portal: inicio', () => portalHighlights(deps, undefined)),
    portal('portal: mapa', () => portalMap(deps, portalPropertyQuerySchema.parse({}))),
    portal('portal: mapa ciudad', () => portalMap(deps, portalPropertyQuerySchema.parse({ city: 'cali' }))),
    portal('catálogo: lista', () => listPublicProperties(deps, grande.slug, publicPropertyQuerySchema.parse({}))),
    portal('catálogo: detalle', () => getPublicProperty(deps, grande.slug, ref.propiedadPublica)),
    {
      nombre: 'asistente: lead por teléfono',
      grupo: 'asistente',
      modo: 'tenant',
      t: 1,
      correr: () =>
        withTenant(cx.dbs.app, { tenantId: grande.tenantId, userId: null, role: 'agent' }, (tx) =>
          findLeadByIdentity(tx, grande.tenantId, { channel: 'whatsapp', phone: ref.telefono }),
        ),
    },
    {
      nombre: 'asistente: buscar propiedades',
      grupo: 'asistente',
      modo: 'tenant',
      t: 1,
      // Mismo SQL que `bot-gateway/routes/properties.ts` (B.1): búsqueda + total.
      correr: () =>
        withTenant(cx.dbs.app, { tenantId: grande.tenantId, userId: null, role: 'agent' }, async (tx) => {
          const args = sql`${grande.tenantId}::uuid, ${'rent'}::text, ${'apartment'}::text,
            ${5_000_000}::numeric, ${null}::numeric, ${2}::int, ${'Medellín'}::text, ${null}::text`
          await tx.execute(sql`select * from public.search_properties_flexible(${args}, ${5}::int, ${0}::int)`)
          await tx.execute(sql`select public.search_properties_flexible_count(${args}) as n`)
        }),
    },
  ]
}
