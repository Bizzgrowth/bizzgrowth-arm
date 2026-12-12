import type { UserRole } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { expect, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryKeys } from '@/lib/query-keys'
import { createTestQueryClient, makeSession } from './utils'

/*
 * Ayudantes de las pruebas del «⋯» + clic derecho de los listados: una app mínima con el
 * rol pedido, las rutas que enlazan las acciones y la comparación «mismas opciones por las dos
 * vías» (el «⋯» y el clic derecho de la fila).
 */

export async function renderWithRoutes(
  role: UserRole,
  ui: ReactNode,
  paths: string[] = [],
  seed?: (qc: ReturnType<typeof createTestQueryClient>) => void,
) {
  const root = createRootRoute({ component: () => <Outlet /> })
  const home = createRoute({ getParentRoute: () => root, path: '/', component: () => <>{ui}</> })
  const others = paths.map((path) =>
    createRoute({ getParentRoute: () => root, path, component: () => <p>destino {path}</p> }),
  )
  const router = createRouter({
    routeTree: root.addChildren([home, ...others]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  seed?.(queryClient)
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router as never} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return { router, queryClient }
}

// Floating UI en happy-dom (todo mide 0 px) puede marcar el menú como oculto: se lee el DOM.
export const optionsOf = (menu: HTMLElement) =>
  [...menu.querySelectorAll('[role^="menuitem"]')].map((el) => el.textContent)

export const menuItem = (menu: HTMLElement, name: string) => {
  const el = [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find(
    (x) => x.textContent === name,
  )
  if (!el) throw new Error(`sin la opción «${name}»`)
  return el
}

/**
 * Abre el «⋯» (botón con `buttonName`) y luego el clic derecho de `row()` y devuelve las opciones
 * de cada vía. Cierra y limpia al terminar.
 */
export async function bothMenus(buttonName: string, row: () => HTMLElement | null) {
  const user = userEvent.setup()
  const button = screen.queryByRole('button', { name: buttonName })
  let dots: (string | null)[] | null = null
  if (button) {
    await user.click(button)
    dots = optionsOf(await screen.findByRole('menu'))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  }
  const el = row()
  if (!el) throw new Error('sin fila')
  // `false` = el navegador NO muestra su menú: lo captó el menú propio.
  expect(fireEvent.contextMenu(el, { clientX: 30, clientY: 30 })).toBe(false)
  const context = optionsOf(await screen.findByRole('menu'))
  cleanup()
  return { dots, context }
}

async function closeMenu() {
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
}

/**
 * Las TRES vías de un elemento con acciones: el «⋯» visible (botón `buttonName`), el clic
 * derecho propio (nunca el del navegador), la tecla de menú / Mayús+F10 y la pulsación larga en
 * táctil. Devuelve las opciones de cada vía (deben ser idénticas y en el mismo orden). `row` se
 * evalúa de nuevo en cada vía (con el menú abierto el resto queda aria-hidden).
 */
export async function threeWays(buttonName: string | RegExp, row: () => HTMLElement | null) {
  const user = userEvent.setup()
  const el = () => {
    const found = row()
    if (!found) throw new Error('sin fila')
    return found
  }
  await user.click(screen.getByRole('button', { name: buttonName }))
  const dots = optionsOf(await screen.findByRole('menu'))
  await closeMenu()

  // `false` = el navegador NO muestra su menú: lo captó el menú propio.
  expect(fireEvent.contextMenu(el(), { clientX: 30, clientY: 30 })).toBe(false)
  const context = optionsOf(await screen.findByRole('menu'))
  await closeMenu()

  const target = el()
  target.focus()
  expect(fireEvent.keyDown(target, { key: 'F10', shiftKey: true })).toBe(false)
  const keyboard = optionsOf(await screen.findByRole('menu'))
  await closeMenu()

  vi.useFakeTimers()
  try {
    fireEvent.pointerDown(el(), { pointerType: 'touch', clientX: 20, clientY: 30 })
    act(() => {
      vi.advanceTimersByTime(750)
    })
  } finally {
    vi.useRealTimers()
  }
  const touch = optionsOf(await screen.findByRole('menu'))
  cleanup()
  return { dots, context, keyboard, touch }
}

/** Comprueba que las cuatro formas de abrir el menú dan exactamente las mismas opciones. */
export function expectSameMenu(
  ways: { dots: unknown; context: unknown; keyboard: unknown; touch: unknown },
  expected: (string | null)[],
) {
  expect(ways.dots).toEqual(expected)
  expect(ways.context).toEqual(expected)
  expect(ways.keyboard).toEqual(expected)
  expect(ways.touch).toEqual(expected)
}
