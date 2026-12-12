import type { ApiKey } from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import ApiKeysTab from '../../../../src/features/connectors/tabs/api-keys-tab'
import { apiKeysQuery } from '../../../../src/features/settings/queries'
import { renderWithSession, stubApi } from '../../settings/test-helpers'

const NOW = '2026-11-07T15:00:00.000Z'
const SECRET = `imb_${'a1b2c3d4'.repeat(8)}`

const existing: ApiKey = {
  id: 'e5f6a7b8-1c2d-4e3f-8a4b-5c6d7e8f9a01',
  name: 'Formulario del sitio web',
  label: null,
  keyPrefix: '3f9a2c71',
  scopes: ['read', 'write'],
  isActive: true,
  rateLimitPerMinute: 60,
  lastUsedAt: null,
  expiresAt: null,
  createdBy: null,
  createdAt: NOW,
}

describe('API keys — la clave se muestra una sola vez', () => {
  it('muestra la clave tras crearla y desaparece al cerrar el diálogo', async () => {
    const { calls } = stubApi({
      'GET /v1/api-keys': () => ({ body: { items: [existing] } }),
      'POST /v1/api-keys': () => ({
        status: 201,
        body: {
          ...existing,
          id: 'e5f6a7b8-9c2d-4e3f-8a4b-5c6d7e8f9a09',
          name: 'Integración CRM',
          keyPrefix: 'a1b2c3d4',
          key: SECRET,
        },
      }),
    })
    const { queryClient } = renderWithSession(<ApiKeysTab canManage />)
    expect(await screen.findByText('Formulario del sitio web')).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Crear API key' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Nombre'), 'Integración CRM')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Crear API key' }))

    // 1) Se ve la clave completa (una vez) con aviso.
    expect((await screen.findByTestId('api-key-secret')).textContent).toBe(SECRET)
    expect(screen.getByText(/no podrás volver a verla/)).toBeTruthy()
    const post = calls.find((c) => c.method === 'POST')
    expect(post?.body).toEqual({
      name: 'Integración CRM',
      scopes: ['read', 'write'],
      rateLimitPerMinute: 60,
      expiresAt: null,
    })
    // Comando listo para probarla, con la URL base y sin mostrar la clave entera.
    expect(screen.getByText(/curl ".*\/api\/v1\/whoami"/)).toBeTruthy()

    // 2) La caché de la lista NUNCA guarda la clave en claro.
    const cached = queryClient.getQueryData(apiKeysQuery.queryKey)
    expect(JSON.stringify(cached)).not.toContain(SECRET)

    // 3) Al cerrar, la clave desaparece del documento; la lista solo muestra el prefijo.
    await userEvent.click(screen.getByRole('button', { name: 'Ya la copié' }))
    await waitFor(() => expect(screen.queryByTestId('api-key-secret')).toBeNull())
    expect(document.body.textContent).not.toContain(SECRET)
    expect(await screen.findByText('Integración CRM')).toBeTruthy()
    expect(screen.getByText('imb_a1b2c3d4…')).toBeTruthy()

    // 4) Reabrir el diálogo muestra el formulario vacío, no la clave anterior.
    await userEvent.click(screen.getByRole('button', { name: 'Crear API key' }))
    const again = await screen.findByRole('dialog')
    expect(within(again).queryByTestId('api-key-secret')).toBeNull()
    expect((within(again).getByLabelText('Nombre') as HTMLInputElement).value).toBe('')
  })
})

describe('API keys — editar, rotar y documentación', () => {
  it('rotar muestra el nuevo secreto una vez y la lista conserva solo el prefijo', async () => {
    const NEW = `imb_${'9f8e7d6c'.repeat(8)}`
    const { calls } = stubApi({
      'GET /v1/api-keys': () => ({ body: { items: [existing] } }),
      [`POST /v1/api-keys/${existing.id}/rotate`]: () => ({
        body: { ...existing, keyPrefix: '9f8e7d6c', key: NEW },
      }),
    })
    const { queryClient } = renderWithSession(<ApiKeysTab canManage />)
    await userEvent.click(
      await screen.findByRole('button', { name: `Más acciones de ${existing.name}` }),
    )
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rotar clave' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Rotar clave' }))
    expect((await screen.findByTestId('api-key-secret')).textContent).toBe(NEW)
    expect(calls.some((c) => c.method === 'POST' && c.path.endsWith('/rotate'))).toBe(true)
    expect(JSON.stringify(queryClient.getQueryData(apiKeysQuery.queryKey))).not.toContain(NEW)
    await userEvent.click(screen.getByRole('button', { name: 'Ya la copié' }))
    await waitFor(() => expect(screen.queryByTestId('api-key-secret')).toBeNull())
    expect(await screen.findByText('imb_9f8e7d6c…')).toBeTruthy()
  })

  it('editar envía solo los campos del formulario (sin tocar el vencimiento)', async () => {
    const { calls } = stubApi({
      'GET /v1/api-keys': () => ({ body: { items: [existing] } }),
      [`PATCH /v1/api-keys/${existing.id}`]: () => ({
        body: { ...existing, name: 'Sitio web v2', scopes: ['read'] },
      }),
    })
    renderWithSession(<ApiKeysTab canManage />)
    await userEvent.click(
      await screen.findByRole('button', { name: `Más acciones de ${existing.name}` }),
    )
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Editar' }))
    const dialog = await screen.findByRole('dialog')
    const name = within(dialog).getByLabelText('Nombre')
    await userEvent.clear(name)
    await userEvent.type(name, 'Sitio web v2')
    // Acceso en lenguaje simple (no casillas de scopes) y el límite en «Más opciones».
    const both = within(dialog).getByRole('radio', {
      name: /Lectura y escritura/,
    }) as HTMLInputElement
    expect(both.checked).toBe(true)
    expect(within(dialog).queryByLabelText('Peticiones por minuto')).toBeNull()
    await userEvent.click(within(dialog).getByRole('radio', { name: /Solo lectura/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    const patch = calls.find((c) => c.method === 'PATCH')
    // Solo lo que cambió (el límite y el vencimiento no se tocaron).
    expect(patch?.body).toEqual({ name: 'Sitio web v2', scopes: ['read'] })
    expect(await screen.findByText('Sitio web v2')).toBeTruthy()
  })

  it('la documentación lista los endpoints con ejemplos curl', async () => {
    stubApi({ 'GET /v1/api-keys': () => ({ body: { items: [] } }) })
    renderWithSession(<ApiKeysTab canManage={false} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Documentación' }))
    const sheet = await screen.findByRole('dialog')
    expect(await within(sheet).findByText('/v1/whoami')).toBeTruthy()
    expect(within(sheet).getByText('Crear un lead')).toBeTruthy()
    await userEvent.click(within(sheet).getByRole('button', { name: /Crear un lead/ }))
    expect(await within(sheet).findByText(/curl -X POST ".*\/v1\/leads"/)).toBeTruthy()
    // Cuerpo estricto, errores propios y ejemplo en JavaScript.
    expect(within(sheet).getByText('409 CONFLICT')).toBeTruthy()
    expect(within(sheet).getByText(/Campo no reconocido/)).toBeTruthy()
    await userEvent.click(
      within(sheet).getAllByRole('tab', { name: 'JavaScript' })[0] as HTMLElement,
    )
    expect(await within(sheet).findByText(/const res = await fetch\('.*\/v1\/leads'/)).toBeTruthy()
    expect(within(sheet).getByRole('link', { name: /Descargar OpenAPI/ })).toBeTruthy()
  })
})
