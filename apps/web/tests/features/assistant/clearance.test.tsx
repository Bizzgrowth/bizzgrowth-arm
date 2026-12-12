import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assistantClearanceRef } from '../../../src/features/assistant/clearance'

/* Las barras de acción fijas suben la burbuja (variable CSS `--assistant-lift`). */

const lift = () => document.documentElement.style.getPropertyValue('--assistant-lift')

function Bar({
  position,
  right = 1024,
  bottom = window.innerHeight,
}: {
  position: string
  right?: number
  bottom?: number
}) {
  return (
    <div
      ref={(el) => {
        if (el) {
          vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
            height: 64,
            right,
            bottom,
            top: bottom - 64,
          } as DOMRect)
        }
        return assistantClearanceRef(el)
      }}
      style={{ position: position as 'static', bottom: '0px' }}
    />
  )
}

afterEach(() => document.documentElement.style.removeProperty('--assistant-lift'))

describe('assistantClearanceRef', () => {
  it('una barra pegada al fondo bajo la burbuja la sube su alto + margen; al desmontar vuelve', () => {
    const { unmount } = render(<Bar position="sticky" />)
    expect(lift()).toBe('76px')
    unmount()
    expect(lift()).toBe('')
  })

  it('no sube si la barra no es fija/pegada, no llega a la franja de la burbuja o no está al fondo', () => {
    render(
      <>
        <Bar position="static" />
        <Bar position="fixed" right={500} />
        {/* `sticky` aún no pegada (o `fixed` atrapado en un ancestro con transform). */}
        <Bar position="sticky" bottom={300} />
      </>,
    )
    expect(lift()).toBe('')
  })
})
