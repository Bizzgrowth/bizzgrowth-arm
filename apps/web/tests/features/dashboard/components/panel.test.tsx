import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Panel } from '../../../../src/features/dashboard/components/panel'

describe('Panel del dashboard', () => {
  it('es una región con el nombre de su título (lectores de pantalla y E2E)', () => {
    render(
      <>
        <Panel title="Próximas citas" description="Las siguientes visitas">
          <p>contenido A</p>
        </Panel>
        <Panel title="Leads recientes">
          <p>contenido B</p>
        </Panel>
      </>,
    )
    expect(screen.getByRole('region', { name: 'Próximas citas' }).textContent).toContain(
      'contenido A',
    )
    expect(screen.getByRole('region', { name: 'Leads recientes' }).textContent).toContain(
      'contenido B',
    )
  })
})
