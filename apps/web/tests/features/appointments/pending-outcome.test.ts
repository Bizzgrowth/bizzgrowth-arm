import { describe, expect, it } from 'vitest'
import { isPendingOutcomeFilter } from '../../../src/features/appointments/components/pending-outcome-notice'
import { needsOutcome } from '../../../src/features/appointments/status'

const NOW = Date.parse('2026-11-17T20:00:00Z')
const at = (
  iso: string,
  status: 'scheduled' | 'confirmed' | 'completed' | 'no_show' | 'cancelled',
) => ({
  status,
  scheduledAt: iso,
  durationMinutes: 60,
})

describe('visitas sin resultado', () => {
  it('solo las agendadas o confirmadas que ya terminaron', () => {
    expect(needsOutcome(at('2026-11-17T18:00:00Z', 'scheduled'), NOW)).toBe(true)
    expect(needsOutcome(at('2026-11-16T15:00:00Z', 'confirmed'), NOW)).toBe(true)
    // En curso (empezó hace 30 min y dura 60): todavía no.
    expect(needsOutcome(at('2026-11-17T19:30:00Z', 'scheduled'), NOW)).toBe(false)
    expect(needsOutcome(at('2026-11-18T15:00:00Z', 'scheduled'), NOW)).toBe(false)
    for (const s of ['completed', 'no_show', 'cancelled'] as const) {
      expect(needsOutcome(at('2026-11-16T15:00:00Z', s), NOW)).toBe(false)
    }
  })

  it('el aviso se oculta cuando ya está aplicado su filtro', () => {
    expect(isPendingOutcomeFilter({ when: 'past', status: ['confirmed', 'scheduled'] })).toBe(true)
    expect(isPendingOutcomeFilter({ when: 'past', status: ['scheduled'] })).toBe(false)
    expect(isPendingOutcomeFilter({ status: ['scheduled', 'confirmed'] })).toBe(false)
    expect(isPendingOutcomeFilter({})).toBe(false)
  })
})
