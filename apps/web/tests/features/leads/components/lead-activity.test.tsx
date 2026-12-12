import { type LeadDetail, type LeadListItem, leadDetailSchema } from '@inmobiliaria/contracts'
import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  appointmentChangeText,
  handledByChip,
  handledByDetail,
  handledByNames,
  statusChangeText,
} from '../../../../src/features/leads/activity-labels'
import { LeadCard } from '../../../../src/features/leads/components/lead-card'
import { LeadProfileCard } from '../../../../src/features/leads/components/lead-profile-card'
import { LeadTable } from '../../../../src/features/leads/components/lead-table'
import { renderWithRouter } from '../../../support/utils'

/*
 * Leads más visuales y con quién atendió: foto guardada del contacto (o iniciales, nunca
 * «?») en la tarjeta y la lista, chip «Atiende: …», fila «Atendido por» de la ficha y quién
 * cambió el estado (tooltip de la píldora y línea en la ficha).
 */

const NOW = Date.now()
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString()
const ADMIN = { id: '0b8a8a4e-0000-4000-8000-0000000000a1', fullName: 'Admin Demo' }

const LEAD: LeadDetail = leadDetailSchema.parse({
  id: '0b8a8a4e-0000-4000-8000-000000000151',
  tenantId: '0b8a8a4e-0000-4000-8000-0000000000f1',
  phone: '+573001234567',
  name: 'Laura Gómez',
  email: null,
  status: 'interested',
  score: 40,
  preferences: {},
  assignedTo: null,
  source: 'advisor',
  tags: [],
  notes: null,
  lastContactAt: ago(30),
  conversationSummary: null,
  createdAt: ago(600),
  updatedAt: ago(30),
  assignedUser: null,
  botPaused: false,
  hasCriticalEscalation: false,
  computedScore: {
    value: 40,
    label: 'Medio',
    parts: { stage: 30, propertyViews: 0, appointments: 0, profile: 3, recency: 7 },
  },
  counts: { conversations: 1, appointments: 1, propertyViews: 0, openEscalations: 0 },
  avatarUrl: '/v1/leads/0b8a8a4e-0000-4000-8000-000000000151/avatar?v=abcdef123456',
  handledBy: { kind: 'mixed', aiReplies: 6, humanReplies: 2, last: 'ai', lastHuman: ADMIN },
  statusChange: { at: ago(120), source: 'assistant', actor: null },
  handlers: [{ user: ADMIN, replies: 2 }],
})

const noPhoto = (over: Partial<LeadListItem> = {}): LeadListItem => ({
  ...LEAD,
  id: '0b8a8a4e-0000-4000-8000-000000000152',
  avatarUrl: null,
  ...over,
})

describe('textos de «Atendido por» y del estado', () => {
  it('los tres casos del chip y la proporción', () => {
    const ai = { kind: 'ai', aiReplies: 3, humanReplies: 0, last: 'ai', lastHuman: null } as const
    const human = {
      kind: 'human',
      aiReplies: 0,
      humanReplies: 1,
      last: 'human',
      lastHuman: ADMIN,
    } as const
    expect(handledByChip(ai)).toBe('Atiende: Empleado IA')
    expect(handledByChip(human)).toBe('Atiende: Admin')
    expect(handledByChip(LEAD.handledBy ?? ai)).toBe('Atienden: Empleado IA y Admin')
    expect(handledByDetail(ai)).toBe('3 respuestas')
    expect(handledByDetail(LEAD.handledBy ?? ai)).toBe(
      'Empleado IA 75 % · personas 25 % · último: Empleado IA',
    )
    expect(handledByNames(LEAD.handledBy ?? ai, LEAD.handlers)).toBe('Empleado IA y Admin Demo')
    expect(handledByNames(human, [{ user: null, replies: 1 }])).toBe('una persona desde la app')
  })

  it('quién cambió el estado y quién agendó la cita', () => {
    expect(statusChangeText({ at: ago(120), source: 'assistant', actor: null }, NOW)).toBe(
      'lo marcó el Empleado IA hace 2 horas',
    )
    expect(statusChangeText({ at: ago(5), source: 'staff', actor: ADMIN }, NOW)).toBe(
      'lo marcó Admin Demo hace 5 minutos',
    )
    const at = ago(10)
    expect(appointmentChangeText({ kind: 'created', source: 'assistant', actor: null, at })).toBe(
      'Agendada por Empleado IA',
    )
    expect(appointmentChangeText({ kind: 'rescheduled', source: 'staff', actor: ADMIN, at })).toBe(
      'Reprogramada por Admin Demo',
    )
    expect(appointmentChangeText({ kind: 'cancelled', source: 'owner', actor: null, at })).toBe(
      'Cancelada por el propietario',
    )
  })
})

describe('tarjeta y lista', () => {
  it('la tarjeta muestra la foto guardada, el chip y quién marcó el estado', async () => {
    const { container } = await renderWithRouter(<LeadCard lead={LEAD} canWrite />)
    const img = container.querySelector('img[data-contact-photo]')
    expect(img?.getAttribute('src')).toBe(`/api${LEAD.avatarUrl}`)
    expect(screen.getByText('Atienden: Empleado IA y Admin')).toBeTruthy()
    const pill = screen.getByRole('button', { name: /Estado de Laura Gómez/ })
    expect(pill.getAttribute('title')).toBe('Interesado · lo marcó el Empleado IA hace 2 horas')
  })

  it('sin foto: iniciales (o dígitos), nunca «?»; sin respuestas, sin chip', async () => {
    const { container } = await renderWithRouter(
      <>
        <LeadCard lead={noPhoto({ handledBy: null })} canWrite={false} />
        <LeadCard
          lead={noPhoto({ id: '0b8a8a4e-0000-4000-8000-000000000153', name: null })}
          canWrite={false}
        />
      </>,
    )
    expect(container.querySelector('img[data-contact-photo]')).toBeNull()
    expect(container.textContent).toContain('LG')
    expect(container.textContent).toContain('67')
    expect(container.textContent).not.toContain('?')
    expect(screen.getAllByText(/Atiende/)).toHaveLength(1)
  })

  it('la fila de la lista lleva el avatar y el chip junto al nombre', async () => {
    await renderWithRouter(
      <LeadTable
        items={[
          LEAD,
          noPhoto({
            handledBy: { kind: 'ai', aiReplies: 4, humanReplies: 0, last: 'ai', lastHuman: null },
          }),
        ]}
        sort="lastContactAt"
        order="desc"
        onSort={() => {}}
        canWrite={false}
      />,
    )
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows).toHaveLength(2)
    const first = within(rows[0] as HTMLElement)
    expect(first.getByText('Atienden: Empleado IA y Admin')).toBeTruthy()
    expect((rows[0] as HTMLElement).querySelector('img[data-contact-photo]')).not.toBeNull()
    const second = within(rows[1] as HTMLElement)
    expect(second.getByText('Atiende: Empleado IA')).toBeTruthy()
    expect((rows[1] as HTMLElement).querySelector('img[data-contact-photo]')).toBeNull()
    expect(second.getByText('LG')).toBeTruthy()
  })
})

describe('ficha del lead', () => {
  it('«Atendido por» con nombres y proporción, y la línea de quién cambió el estado', async () => {
    await renderWithRouter(<LeadProfileCard lead={LEAD} />)
    expect(screen.getByText('Iniciado por asesor')).toBeTruthy()
    const handled = screen.getByTestId('lead-handled-by')
    expect(handled.textContent).toContain('Empleado IA y Admin Demo')
    expect(handled.textContent).toContain('Empleado IA 75 % · personas 25 % · último: Empleado IA')
    expect(screen.getByTestId('lead-status-change').textContent).toBe(
      'Interesado · lo marcó el Empleado IA hace 2 horas',
    )
  })

  it('sin respuestas ni cambio anotado lo dice sin inventar', async () => {
    await renderWithRouter(
      <LeadProfileCard lead={{ ...LEAD, handledBy: null, statusChange: null, handlers: [] }} />,
    )
    expect(screen.getByText('Nadie le ha respondido aún')).toBeTruthy()
    expect(screen.queryByTestId('lead-status-change')).toBeNull()
  })
})
