import {
  type DashboardStats,
  type EscalationListItem,
  escalationListItemSchema,
  type ProcessLog,
  type SpecialDate,
  type User,
  type VisitSchedule,
} from '@inmobiliaria/contracts'
import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SpecialDatesSection } from '../../src/features/agenda/components/special-dates-section'
import { VisitSchedulesSection } from '../../src/features/agenda/components/visit-schedules-section'
import { NumberCard } from '../../src/features/channels/whatsapp/number-card'
import type { NumberActions } from '../../src/features/channels/whatsapp/route-row'
import { RecentLeads } from '../../src/features/dashboard/components/widgets'
import { EscalationRow } from '../../src/features/escalations/components/escalation-row'
import { ProcessLogsTable } from '../../src/features/monitor/process-logs-table'
import TeamTab from '../../src/features/settings/tabs/team-tab'
import { expectSameMenu, renderWithRoutes, threeWays } from '../support/row-menus'
import { number, route, twoRoutes } from '../support/whatsapp-numbers'
import { stubApi } from './settings/test-helpers'

/*
 * Escalaciones, Agenda, Canales, Equipo, Tablero y Monitor: el «⋯», el clic derecho, la
 * tecla de menú y la pulsación larga abren el MISMO menú (mismas opciones y orden), y solo con
 * las acciones que el rol puede hacer.
 */

const NOW = '2026-11-30T15:00:00.000Z'
const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const escalation = (over: Partial<EscalationListItem> = {}): EscalationListItem =>
  escalationListItemSchema.parse({
    id: UUID(1),
    tenantId: UUID(2),
    ticketNumber: 'ESC-001',
    leadId: UUID(3),
    conversationId: null,
    propertyId: UUID(4),
    providerId: null,
    reason: 'cliente_solicita_humano',
    reasonDetail: null,
    problemCategory: null,
    priority: 'normal',
    status: 'open',
    origin: 'manual',
    reporterName: null,
    assignedTo: null,
    assignedAt: null,
    resolvedAt: null,
    closedAt: null,
    resolutionNotes: null,
    createdAt: NOW,
    updatedAt: NOW,
    lead: { id: UUID(3), name: 'Ana Ruiz', phone: '+573001112233' },
    property: { id: UUID(4), title: 'Casa en Envigado', address: null, propertyCode: 'C-1' },
    assignedUser: null,
    attachmentsCount: 0,
    ...over,
  })

const li = (text: string) => () => screen.getByText(text).closest('li')

describe('Escalaciones', () => {
  const paths = ['/escalations/$id', '/leads/$id', '/properties/$id']
  it('administrador: abrir, lead, propiedad y tomarla', async () => {
    await renderWithRoutes(
      'admin',
      <ul>
        <EscalationRow item={escalation()} />
      </ul>,
      paths,
    )
    const ways = await threeWays('Acciones de la escalación ESC-001', li('ESC-001'))
    expectSameMenu(ways, [
      'Abrir en otra pestaña',
      'Ver el lead y su conversación',
      'Ver la propiedad',
      'Tomar escalación',
      'Marcar como resuelta',
    ])
  })

  it('ya tomada: no se ofrece tomarla (sí resolverla)', async () => {
    await renderWithRoutes(
      'admin',
      <ul>
        <EscalationRow item={escalation({ status: 'in_progress' })} />
      </ul>,
      paths,
    )
    const ways = await threeWays('Acciones de la escalación ESC-001', li('ESC-001'))
    expectSameMenu(ways, [
      'Abrir en otra pestaña',
      'Ver el lead y su conversación',
      'Ver la propiedad',
      'Marcar como resuelta',
    ])
  })

  it('solo lectura: sin tomarla', async () => {
    await renderWithRoutes(
      'read_only',
      <ul>
        <EscalationRow item={escalation()} />
      </ul>,
      paths,
    )
    const ways = await threeWays('Acciones de la escalación ESC-001', li('ESC-001'))
    expectSameMenu(ways, [
      'Abrir en otra pestaña',
      'Ver el lead y su conversación',
      'Ver la propiedad',
    ])
  })
})

describe('Agenda', () => {
  it('fechas especiales: editar y eliminar (solo con permiso de configuración)', async () => {
    const date: SpecialDate = {
      date: '2026-12-24',
      kind: 'closed',
      startTime: null,
      endTime: null,
      note: 'Nochebuena',
      isActive: true,
    }
    stubApi({ 'GET /v1/agenda/special-dates': () => ({ body: { items: [date] } }) })
    await renderWithRoutes('admin', <SpecialDatesSection />)
    await screen.findByText(/Nochebuena/)
    const ways = await threeWays('Acciones de 2026-12-24', () =>
      screen.getByText(/Nochebuena/).closest('li'),
    )
    expectSameMenu(ways, ['Editar', 'Eliminar'])
  })

  it('horarios de visita: editar y eliminar', async () => {
    const schedule: VisitSchedule = {
      id: UUID(9),
      name: 'Sala de ventas',
      slots: [{ dayOfWeek: 6, startTime: '10:00', endTime: '13:00' }],
      isActive: true,
      properties: [],
      updatedAt: NOW,
    }
    stubApi({ 'GET /v1/agenda/visit-schedules': () => ({ body: { items: [schedule] } }) })
    await renderWithRoutes('admin', <VisitSchedulesSection />)
    await screen.findByText('Sala de ventas')
    const ways = await threeWays('Acciones de Sala de ventas', li('Sala de ventas'))
    expectSameMenu(ways, ['Editar', 'Eliminar'])
  })
})

describe('Canales de WhatsApp', () => {
  const actions: NumberActions = {
    connectQr: () => {},
    connectMeta: () => {},
    unlink: () => {},
    deleteRoute: () => {},
    deleteNumber: () => {},
    templates: () => {},
    twilioTemplates: () => {},
    setActive: () => {},
    makeDefault: () => {},
    setProtection: () => {},
    relink: () => {},
  }
  const card = (n = number()) => (
    <ul>
      <NumberCard number={n} canManage qrAvailable actions={actions} switchingRouteId={null} />
    </ul>
  )

  it('bandeja predeterminada por QR: protección, bloqueados y borrar', async () => {
    await renderWithRoutes('admin', card())
    const ways = await threeWays('Más acciones de Ventas', li('Ventas'))
    expectSameMenu(ways, [
      'Proteger como número nuevo (7 días)',
      'Contactos bloqueados',
      'Borrar bandeja',
    ])
  })

  it('bandeja no predeterminada: también «Hacer predeterminada»', async () => {
    await renderWithRoutes('admin', card(number({ isDefault: false, routes: [route()] })))
    const ways = await threeWays('Más acciones de Ventas', li('Ventas'))
    expectSameMenu(ways, [
      'Hacer predeterminada',
      'Proteger como número nuevo (7 días)',
      'Contactos bloqueados',
      'Borrar bandeja',
    ])
  })

  it('cada vía tiene su propio menú (desvincular y borrar)', async () => {
    await renderWithRoutes('admin', card(twoRoutes()))
    const ways = await threeWays('Más acciones de la vía API oficial de Meta', () =>
      screen.getByText('API oficial de Meta').closest('li'),
    )
    expectSameMenu(ways, ['Desvincular', 'Borrar vía'])
  })
})

describe('Equipo', () => {
  const member = (over: Partial<User> = {}): User => ({
    id: UUID(21),
    tenantId: UUID(22),
    email: 'luis@sol.co',
    fullName: 'Luis Pérez',
    avatarUrl: null,
    avatarSourceUrl: null,
    avatarCrop: null,
    phone: '+573001234567',
    role: 'agent',
    isActive: true,
    status: 'active',
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  })
  const page = (items: User[]) => ({
    items,
    total: items.length,
    page: 1,
    pageSize: 100,
    totalPages: 1,
  })

  it('administrador: editar, cambiar rol, desactivar y eliminar', async () => {
    stubApi({ 'GET /v1/users': () => ({ body: page([member()]) }) })
    await renderWithRoutes('admin', <TeamTab canManage />)
    await screen.findByText('Luis Pérez')
    const ways = await threeWays('Acciones para Luis Pérez', li('Luis Pérez'))
    const roles = (ways.dots as string[]).filter((o) => /Administrador|Asesor|Solo lectura/.test(o))
    expect(roles.length).toBeGreaterThan(0)
    expectSameMenu(ways, ways.dots as string[])
    expect(ways.dots).toContain('Editar datos')
    expect(ways.dots).toContain('Desactivar')
    expect(ways.dots).toContain('Eliminar')
  })

  it('invitado: también «Reenviar invitación»', async () => {
    stubApi({
      'GET /v1/users': () => ({ body: page([member({ status: 'invited', isActive: false })]) }),
    })
    await renderWithRoutes('admin', <TeamTab canManage />)
    await screen.findByText('Luis Pérez')
    const ways = await threeWays('Acciones para Luis Pérez', li('Luis Pérez'))
    expectSameMenu(ways, ways.dots as string[])
    expect(ways.dots).toContain('Reenviar invitación')
    expect(ways.dots).toContain('Reactivar')
  })
})

describe('Tablero', () => {
  it('leads recientes: abrir y abrir en otra pestaña, con la foto que ya tenían', async () => {
    const items: DashboardStats['recentLeads'] = [
      {
        id: UUID(31),
        name: 'Marta Gil',
        phone: '+573001112233',
        status: 'new',
        createdAt: NOW,
        channel: 'whatsapp',
        avatarUrl: null,
      },
    ]
    await renderWithRoutes('admin', <RecentLeads items={items} loading={false} />, ['/leads/$id'])
    const ways = await threeWays('Acciones de Marta Gil', () =>
      screen.getByText('Marta Gil').closest('a'),
    )
    expectSameMenu(ways, ['Abrir', 'Abrir en otra pestaña'])
  })
})

describe('Monitor', () => {
  it('registros del pipeline: ver detalle', async () => {
    const log: ProcessLog = {
      id: UUID(41),
      loggedAt: NOW,
      phone: '+573001112233',
      leadId: null,
      whatsappMsgId: 'wamid.1',
      step: 'ai_response',
      status: 'success',
      durationMs: 120,
      details: null,
    }
    await renderWithRoutes('admin', <ProcessLogsTable logs={[log]} onSelect={() => {}} />)
    const ways = await threeWays(
      /Acciones del registro/,
      () => screen.getAllByRole('row')[1] ?? null,
    )
    expectSameMenu(ways, ['Ver detalle'])
  })
})
