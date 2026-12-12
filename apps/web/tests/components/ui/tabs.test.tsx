import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

/*
 * Si las pestañas no caben (Monitor a 390 px), la lista se desplaza en horizontal y el borde
 * con pestañas ocultas se desvanece (`data-fade`), en vez de cortar la última sin aviso.
 */

function sizeList(list: HTMLElement, { client, scroll }: { client: number; scroll: number }) {
  Object.defineProperty(list, 'clientWidth', { configurable: true, value: client })
  Object.defineProperty(list, 'scrollWidth', { configurable: true, value: scroll })
}

afterEach(() => vi.restoreAllMocks())

function renderTabs(value = 'a') {
  return render(
    <Tabs value={value}>
      <TabsList aria-label="Secciones">
        <TabsTrigger value="a">Salud</TabsTrigger>
        <TabsTrigger value="b">Registros</TabsTrigger>
        <TabsTrigger value="c">Pruebas</TabsTrigger>
        <TabsTrigger value="d">Probar asistente</TabsTrigger>
      </TabsList>
    </Tabs>,
  )
}

describe('TabsList con desbordamiento', () => {
  it('sin desbordar no hay degradado', () => {
    renderTabs()
    expect(screen.getByRole('tablist').getAttribute('data-fade')).toBe('none')
  })

  it('con pestañas ocultas a la derecha se desvanece el final; al desplazar, ambos lados y luego el inicio', () => {
    renderTabs()
    const list = screen.getByRole('tablist')
    sizeList(list, { client: 300, scroll: 480 })
    act(() => {
      list.scrollLeft = 0
      fireEvent.scroll(list)
    })
    expect(list.getAttribute('data-fade')).toBe('end')
    act(() => {
      list.scrollLeft = 90
      fireEvent.scroll(list)
    })
    expect(list.getAttribute('data-fade')).toBe('both')
    act(() => {
      list.scrollLeft = 180
      fireEvent.scroll(list)
    })
    expect(list.getAttribute('data-fade')).toBe('start')
  })
})
