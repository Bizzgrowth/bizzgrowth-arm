import { defaultAssistantConfig } from '@inmobiliaria/contracts'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import AssistantCanvas from '@/features/assistant-config/canvas/assistant-canvas'

/*
 * lienzo con `@xyflow/react`: los 11 nodos desde contracts, de solo lectura
 * (sin arrastrar ni conectar), clic en un nodo o en la etiqueta de una conexión → su panel.
 */

describe('Lienzo del asistente', () => {
  it('dibuja los 11 nodos y las etiquetas de las conexiones; clic abre el nodo', async () => {
    const onSelect = vi.fn()
    const config = defaultAssistantConfig()
    render(
      <AssistantCanvas
        config={config}
        selected="search"
        changedNodes={['rules']}
        onSelect={onSelect}
      />,
    )
    const canvas = screen.getByTestId('assistant-canvas')
    const nodes = canvas.querySelectorAll('button[data-node]')
    expect(nodes).toHaveLength(11)
    // La librería oculta los nodos hasta medirlos (happy-dom no mide): se buscan por su atributo.
    const node = (id: string) => {
      const el = canvas.querySelector<HTMLButtonElement>(`button[data-node="${id}"]`)
      if (!el) throw new Error(`sin nodo ${id}`)
      return el
    }
    expect(node('search').getAttribute('aria-pressed')).toBe('true')
    expect(node('search').getAttribute('aria-label')).toMatch(
      /^Búsqueda y presentación\. Activo\. Hasta 3 propiedades/,
    )
    expect(node('rules').getAttribute('aria-label')).toMatch(
      /^Reglas y límites\. Activo, con cambios sin publicar/,
    )
    expect(node('rules').textContent).toContain('Sin publicar')
    await userEvent.click(node('scheduling'))
    expect(onSelect).toHaveBeenCalledWith('scheduling')
    // Sin anclas conectables: nadie puede dejar un flujo roto.
    expect(canvas.querySelectorAll('.react-flow__handle.connectable')).toHaveLength(0)
  })
})
