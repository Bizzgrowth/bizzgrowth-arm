import { screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LeadConsentsCard } from '../../../../src/features/leads/components/lead-consents-card'
import { renderWithRouter } from '../../../support/utils'

/* Tarjeta "Autorización de datos" del lead (evidencia de la API). */

const LEAD = '0b8a8a4e-0000-4000-8000-0000000000aa'

function stub(items: unknown[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(Response.json({ success: true, data: { items } }))),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('LeadConsentsCard', () => {
  it('muestra qué aceptó, cuándo, canal, versión, huella e IP', async () => {
    stub([
      {
        id: '0b8a8a4e-0000-4000-8000-0000000000bb',
        subjectType: 'lead',
        subjectId: LEAD,
        purpose: 'portal_visit',
        event: 'granted',
        channel: 'web',
        consentVersion: 'portal-visita/1',
        textSha256: 'a'.repeat(64),
        document: 'privacy',
        documentVersion: '2.0',
        propertyId: null,
        ip: '203.0.113.7',
        userAgent: 'x',
        declaredBy: null,
        createdAt: '2026-11-09T15:00:00.000Z',
      },
    ])
    await renderWithRouter(<LeadConsentsCard leadId={LEAD} />)
    expect(await screen.findByText('«Solicitar visita» en el portal')).toBeTruthy()
    expect(screen.getByText('portal-visita/1')).toBeTruthy()
    expect(screen.getByText(/IP 203\.0\.113\.7/)).toBeTruthy()
    expect(screen.getByTitle('a'.repeat(64))).toBeTruthy()
  })

  it('sin registros lo dice (la inmobiliaria debe conservar la autorización)', async () => {
    stub([])
    await renderWithRouter(<LeadConsentsCard leadId={LEAD} />)
    expect(await screen.findByText(/Sin autorización registrada/)).toBeTruthy()
  })

  it('la revocatoria y la declaración del equipo se distinguen', async () => {
    const base = {
      subjectType: 'lead',
      subjectId: LEAD,
      textSha256: 'b'.repeat(64),
      documentVersion: '1.0',
      propertyId: null,
      ip: null,
      userAgent: null,
      declaredBy: null,
    }
    stub([
      {
        ...base,
        id: '0b8a8a4e-0000-4000-8000-0000000000e1',
        purpose: 'revocation',
        event: 'revoked',
        channel: 'whatsapp',
        consentVersion: 'revocatoria/1',
        document: 'notice',
        createdAt: '2026-11-10T15:00:00.000Z',
      },
      {
        ...base,
        id: '0b8a8a4e-0000-4000-8000-0000000000e2',
        purpose: 'manual_entry',
        event: 'granted',
        channel: 'panel',
        consentVersion: 'panel-registro/1',
        document: 'transmission',
        createdAt: '2026-11-01T15:00:00.000Z',
      },
    ])
    await renderWithRouter(<LeadConsentsCard leadId={LEAD} />)
    const revoked = await screen.findByText('Revocó la autorización')
    expect(revoked.className).toContain('text-destructive')
    expect(screen.getByText('Declarada por el equipo al registrarlo')).toBeTruthy()
    expect(screen.getByText(/Panel/)).toBeTruthy()
  })
})
