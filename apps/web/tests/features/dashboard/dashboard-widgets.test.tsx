import type { DashboardStats } from '@inmobiliaria/contracts'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '../../../src/components/ui/tooltip'
import { deltaPct } from '../../../src/features/dashboard/components/kpi-grid'
import { LeadFunnel } from '../../../src/features/dashboard/components/lead-funnel'
import { sparkPoints } from '../../../src/features/dashboard/components/sparkline'

const byStatus: DashboardStats['leads']['byStatus'] = {
  new: 20,
  qualified: 30,
  contacted: 20,
  interested: 10,
  negotiating: 10,
  won: 10,
  lost: 0,
}

function renderFunnel(status: DashboardStats['leads']['byStatus']) {
  const stats = { leads: { byStatus: status } } as unknown as DashboardStats
  return render(
    <TooltipProvider>
      <LeadFunnel stats={stats} />
    </TooltipProvider>,
  )
}

describe('KPI: variación y mini-gráfica', () => {
  it('deltaPct: % con un decimal y null si el periodo anterior es 0', () => {
    expect(deltaPct(12, 10)).toBe(20)
    expect(deltaPct(7, 8)).toBe(-12.5)
    expect(deltaPct(5, 0)).toBeNull()
    expect(deltaPct(0, 0)).toBeNull()
  })

  it('sparkPoints: escala desde 0 al máximo y reparte el ancho', () => {
    const pts = sparkPoints([0, 5, 10])
    expect(pts.map((p) => p.x)).toEqual([0, 60, 120])
    expect(pts[2]?.y).toBeLessThan(pts[1]?.y ?? 0)
    expect(pts[1]?.y).toBeLessThan(pts[0]?.y ?? 0)
    // Serie plana en cero: no divide por cero.
    expect(sparkPoints([0, 0]).every((p) => Number.isFinite(p.y))).toBe(true)
    expect(sparkPoints([])).toEqual([])
  })
})

describe('Embudo de leads', () => {
  it('barra segmentada con resumen accesible, leyenda y conversión entre etapas', () => {
    renderFunnel(byStatus)
    const bar = screen.getByRole('img', { name: /Leads por estado/ })
    expect(bar.getAttribute('aria-label')).toContain('Nuevo: 20 (20 %)')
    // Perdido en 0 no dibuja segmento.
    expect(bar.getAttribute('aria-label')).not.toContain('Perdido')
    expect(screen.getByText('100 leads · 90 en proceso')).toBeTruthy()
    // Llegaron a Calificado 80 de 100 → 80 %; a Ganado 10 de 20 → 50 %.
    const chips = screen.getAllByRole('listitem').map((li) => li.textContent ?? '')
    expect(chips).toContain('NuevoCalificado80 %')
    expect(chips).toContain('NegociandoGanado50 %')
  })

  it('sin leads muestra el estado vacío', () => {
    renderFunnel({
      new: 0,
      qualified: 0,
      contacted: 0,
      interested: 0,
      negotiating: 0,
      won: 0,
      lost: 0,
    })
    expect(screen.getByText('Aún no hay leads en el embudo.')).toBeTruthy()
  })
})
