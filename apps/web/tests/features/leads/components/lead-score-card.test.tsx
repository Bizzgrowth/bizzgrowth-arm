import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  LeadScoreCard,
  SCORE_PARTS,
} from '../../../../src/features/leads/components/lead-score-card'

/* El número grande es el puntaje guardado (el de la lista); el desglose es el cálculo de apoyo. */

const computed = {
  value: 69,
  label: 'Alto' as const,
  parts: { stage: 12, propertyViews: 15, appointments: 0, profile: 35, recency: 7 },
}

describe('tarjeta de puntaje del lead', () => {
  it('muestra el puntaje guardado como principal y el calculado como apoyo', () => {
    render(<LeadScoreCard value={52} computed={computed} />)
    expect(screen.getByText('52')).toBeTruthy()
    expect(screen.getByText('Medio')).toBeTruthy()
    expect(screen.getByText('69/100')).toBeTruthy()
  })

  it('los topes del desglose son los de la API y suman 100 (nada de "35/15")', () => {
    render(<LeadScoreCard value={52} computed={computed} />)
    expect(SCORE_PARTS.reduce((t, p) => t + p.max, 0)).toBe(100)
    expect(screen.getByText('35/35')).toBeTruthy()
    expect(screen.getByText('12/20')).toBeTruthy()
  })
})
