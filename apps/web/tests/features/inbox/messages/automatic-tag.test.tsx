import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AutomaticTag } from '../../../../src/features/inbox/messages/bubble-parts'

/* Los avisos automáticos entregados al cliente llevan una marca discreta en el chat. */
describe('marca «Aviso automático»', () => {
  it('se muestra en la burbuja saliente', () => {
    render(<AutomaticTag mine />)
    expect(screen.getByText('Aviso automático')).toBeTruthy()
  })
})
