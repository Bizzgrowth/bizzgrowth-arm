import type { AuthSession, PropertyListItem } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/lib/query-keys'
import {
  NEW_VIEWS_TOAST_ID,
  useNewViewsToast,
  viewsStoreKey,
} from '../../../src/features/properties/use-new-views-toast'
import { createTestQueryClient, makeSession } from '../../support/utils'

const info = vi.fn()
vi.mock('sonner', () => ({ toast: { info: (...a: unknown[]) => info(...a) } }))

const item = (id: string, title: string, viewCount: number, assistantShownCount = 0) =>
  ({ id, title, viewCount, assistantShownCount }) as unknown as PropertyListItem

/** Texto plano de un elemento de React (cadenas y sus hijos, en orden). */
function textOf(node: unknown): string {
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(textOf).join('')
  const children = (node as { props?: { children?: unknown } } | null)?.props?.children
  return children === undefined ? '' : textOf(children)
}

/** Texto de las líneas del aviso (la descripción es un elemento con un párrafo por línea). */
function linesOf(call: unknown[] | undefined): string[] {
  const opts = call?.[1] as { description: { props: { children: unknown } } }
  const children = opts.description.props.children
  const list = Array.isArray(children) ? children : [children]
  return list.map(textOf)
}

function mount(items: PropertyListItem[], session: AuthSession) {
  const qc = createTestQueryClient()
  qc.setQueryData(queryKeys.session, session)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
  return renderHook(() => useNewViewsToast(items), { wrapper })
}

const ana = makeSession('admin')
const luis: AuthSession = { ...ana, user: { ...ana.user, id: 'u2', name: 'Luis' } }

beforeEach(() => {
  localStorage.clear()
  info.mockClear()
})
afterEach(() => localStorage.clear())

describe('P-1 / aviso de novedades al entrar a Propiedades', () => {
  it('primera visita: guarda la foto sin avisar; la siguiente avisa solo los incrementos', async () => {
    mount([item('a', 'Casa en Laureles', 4), item('b', 'Apto Poblado', 3)], ana).unmount()
    await waitFor(() => expect(localStorage.getItem(viewsStoreKey('t1', 'u1'))).not.toBeNull())
    expect(info).not.toHaveBeenCalled()

    mount([item('a', 'Casa en Laureles', 10), item('b', 'Apto Poblado', 3)], ana)
    await waitFor(() => expect(info).toHaveBeenCalledTimes(1))
    expect(info.mock.calls[0]?.[0]).toBe('Desde tu última visita a Propiedades')
    expect(info.mock.calls[0]?.[1]).toMatchObject({ id: NEW_VIEWS_TOAST_ID })
    expect(linesOf(info.mock.calls[0])).toEqual([
      'Portal: 6 visitas nuevas — “Casa en Laureles” (+6)',
    ])
  })

  it('separa las visitas del portal de lo que el asistente mostró por WhatsApp', async () => {
    mount([item('a', 'Apartamento 406', 4, 0), item('b', 'Apartamento 404', 3, 2)], ana).unmount()
    await waitFor(() => expect(localStorage.getItem(viewsStoreKey('t1', 'u1'))).not.toBeNull())
    // Solo el asistente: el portal no cambió.
    mount([item('a', 'Apartamento 406', 4, 1), item('b', 'Apartamento 404', 3, 3)], ana).unmount()
    await waitFor(() => expect(info).toHaveBeenCalledTimes(1))
    expect(linesOf(info.mock.calls[0])).toEqual([
      'WhatsApp: el Empleado IA mostró 2 inmuebles a clientes — “Apartamento 406” (1 cliente), “Apartamento 404” (1 cliente)',
    ])
    // Ambas fuentes a la vez: una línea por fuente.
    mount([item('a', 'Apartamento 406', 5, 3), item('b', 'Apartamento 404', 3, 3)], ana)
    await waitFor(() => expect(info).toHaveBeenCalledTimes(2))
    expect(linesOf(info.mock.calls[1])).toEqual([
      'Portal: 1 visita nueva — “Apartamento 406” (+1)',
      'WhatsApp: el Empleado IA mostró 1 inmueble a clientes — “Apartamento 406” (2 clientes)',
    ])
  })

  it('sin novedades o con contadores que bajan (lead de prueba borrado) no avisa', async () => {
    mount([item('a', 'Casa', 4, 2)], ana).unmount()
    await waitFor(() => expect(localStorage.getItem(viewsStoreKey('t1', 'u1'))).not.toBeNull())
    mount([item('a', 'Casa', 4, 1)], ana).unmount()
    mount([item('a', 'Casa', 4, 1)], ana).unmount()
    await new Promise((r) => setTimeout(r, 20))
    expect(info).not.toHaveBeenCalled()
  })

  it('la foto vieja (solo un número de vistas) sigue sirviendo y no inventa avisos del asistente', async () => {
    localStorage.setItem(viewsStoreKey('t1', 'u1'), JSON.stringify({ a: 4, z: 7 }))
    mount([item('a', 'Casa', 6, 5)], ana)
    await waitFor(() => expect(info).toHaveBeenCalledTimes(1))
    expect(linesOf(info.mock.calls[0])).toEqual(['Portal: 2 visitas nuevas — “Casa” (+2)'])
    const saved = JSON.parse(localStorage.getItem(viewsStoreKey('t1', 'u1')) ?? '{}')
    expect(saved).toEqual({ a: { v: 6, s: 5 }, z: 7 })
  })

  it('un solo aviso por montaje aunque la lista cambie (otra página o filtro)', async () => {
    mount([item('a', 'Casa', 1)], ana).unmount()
    await waitFor(() => expect(localStorage.getItem(viewsStoreKey('t1', 'u1'))).not.toBeNull())
    const qc = createTestQueryClient()
    qc.setQueryData(queryKeys.session, ana)
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    )
    const { rerender } = renderHook(({ list }) => useNewViewsToast(list), {
      wrapper,
      initialProps: { list: [item('a', 'Casa', 3)] },
    })
    await waitFor(() => expect(info).toHaveBeenCalledTimes(1))
    rerender({ list: [item('a', 'Casa', 9)] })
    await new Promise((r) => setTimeout(r, 20))
    expect(info).toHaveBeenCalledTimes(1)
  })

  it('la foto es por usuario: otra persona en el mismo navegador no hereda el aviso', async () => {
    mount([item('a', 'Casa en Laureles', 4)], ana).unmount()
    await waitFor(() => expect(localStorage.getItem(viewsStoreKey('t1', 'u1'))).not.toBeNull())
    // Luis entra por primera vez con más vistas: sin aviso (no es "su" última visita).
    mount([item('a', 'Casa en Laureles', 9)], luis).unmount()
    await waitFor(() => expect(localStorage.getItem(viewsStoreKey('t1', 'u2'))).not.toBeNull())
    expect(info).not.toHaveBeenCalled()
    // Ana vuelve: ve sus 5 vistas nuevas.
    mount([item('a', 'Casa en Laureles', 9)], ana)
    await waitFor(() => expect(info).toHaveBeenCalledTimes(1))
    expect(linesOf(info.mock.calls[0])).toEqual([
      'Portal: 5 visitas nuevas — “Casa en Laureles” (+5)',
    ])
  })
})
