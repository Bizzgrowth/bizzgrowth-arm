import { INTEGRATION_UPDATE_SCHEMAS, type IntegrationStatus } from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { IntegrationSheet } from '../../../../src/features/settings/components/integration-sheet'
import { renderWithSession, stubApi } from '../test-helpers'

const NOW = '2026-11-07T15:00:00.000Z'

const email: IntegrationStatus = {
  kind: 'email',
  label: 'Correo (SMTP)',
  enabled: true,
  config: {
    host: 'smtp.demo.co',
    port: 587,
    secure: false,
    user: 'avisos@demo.co',
    from: 'Demo <avisos@demo.co>',
  },
  secretsSet: ['pass'],
  configured: true,
  source: 'tenant',
  updatedAt: NOW,
}

function stubPut() {
  return stubApi({
    'PUT /v1/integrations/:kind': (c) => ({ body: { ...email, ...(c.body as object) } }),
  })
}

const putBody = (calls: { method: string; body: unknown }[]) =>
  calls.find((c) => c.method === 'PUT')?.body as Record<string, unknown> | undefined

describe('IntegrationSheet — secretos de solo escritura', () => {
  it('los campos secretos nacen vacíos aunque haya un valor guardado', async () => {
    stubPut()
    renderWithSession(<IntegrationSheet status={email} onOpenChange={() => {}} />)
    const pass = (await screen.findByLabelText('Contraseña SMTP')) as HTMLInputElement
    expect(pass.value).toBe('')
    expect(pass.type).toBe('password')
    expect(pass.placeholder).toMatch(/guardado/)
    // La configuración visible sí se precarga.
    expect((screen.getByLabelText('Servidor SMTP') as HTMLInputElement).value).toBe('smtp.demo.co')
  })

  it('guardar sin escribir el secreto NO envía `secrets` (se conserva el guardado)', async () => {
    const { calls } = stubPut()
    const onOpenChange = vi.fn()
    renderWithSession(<IntegrationSheet status={email} onOpenChange={onOpenChange} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(putBody(calls)).toBeDefined())
    const body = putBody(calls)
    expect(body).not.toHaveProperty('secrets')
    expect(body?.config).toMatchObject({ host: 'smtp.demo.co', port: 587 })
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it('envía el secreto escrito y `null` al pulsar "Borrar"', async () => {
    const { calls } = stubPut()
    renderWithSession(<IntegrationSheet status={email} onOpenChange={() => {}} />)
    await userEvent.type(await screen.findByLabelText('Contraseña SMTP'), 'nueva-clave-smtp')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(putBody(calls)?.secrets).toEqual({ pass: 'nueva-clave-smtp' }))

    calls.length = 0
    await userEvent.click(screen.getByRole('button', { name: 'Borrar' }))
    expect((screen.getByLabelText('Contraseña SMTP') as HTMLInputElement).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(putBody(calls)?.secrets).toEqual({ pass: null }))
  })

  it('valida la configuración con el esquema del contrato', async () => {
    const { calls } = stubPut()
    renderWithSession(
      <IntegrationSheet
        status={{ ...email, config: {}, secretsSet: [], source: 'none', configured: false }}
        onOpenChange={() => {}}
      />,
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Guardar' }))
    expect(await screen.findByText('Servidor SMTP requerido')).toBeTruthy()
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0)
  })
})

describe('IntegrationSheet — SMTP solo hacia servidores públicos (SEC-18)', () => {
  it('rechaza hosts privados antes de guardar y solo ofrece puertos de envío de correo', async () => {
    const { calls } = stubPut()
    renderWithSession(<IntegrationSheet status={email} onOpenChange={() => {}} />)
    const host = (await screen.findByLabelText('Servidor SMTP')) as HTMLInputElement
    // El puerto se elige (no se escribe): solo los permitidos por el contrato.
    const ports = within(screen.getByRole('radiogroup', { name: 'Puerto' }))
    expect(ports.getAllByRole('radio').map((r) => r.textContent?.split(' ')[0])).toEqual([
      '587',
      '25',
      '465',
      '2525',
    ])
    expect(ports.getByRole('radio', { name: /587/ }).getAttribute('aria-checked')).toBe('true')

    await userEvent.clear(host)
    await userEvent.type(host, '10.0.0.5')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(
      await screen.findByText(/^Servidor SMTP no permitido: usa un dominio público/),
    ).toBeTruthy()
    expect(host.getAttribute('aria-invalid')).toBe('true')
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0)

    await userEvent.clear(host)
    await userEvent.type(host, 'smtp.proveedor.co')
    await userEvent.click(ports.getByRole('radio', { name: /2525/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() =>
      expect(putBody(calls)?.config).toEqual({
        host: 'smtp.proveedor.co',
        port: 2525,
        secure: false,
        user: 'avisos@demo.co',
        from: 'Demo <avisos@demo.co>',
      }),
    )
  })

  it('con un proveedor conocido solo pide correo y contraseña; 465 activa SSL y el remitente sale del usuario', async () => {
    const { calls } = stubPut()
    const blank = {
      ...email,
      config: {},
      secretsSet: [],
      source: 'none' as const,
      configured: false,
    }
    renderWithSession(<IntegrationSheet status={blank} onOpenChange={() => {}} />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Hostinger' }))
    // Servidor y puerto ya no se piden.
    expect(screen.queryByLabelText('Servidor SMTP')).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: 'Puerto' })).toBeNull()
    expect(screen.getByText(/smtp\.hostinger\.com/)).toBeTruthy()
    await userEvent.type(screen.getByLabelText(/Usuario/), 'ventas@mi-inmobiliaria.co')
    await userEvent.type(screen.getByLabelText('Contraseña SMTP'), 'clave-smtp')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(putBody(calls)).toBeDefined())
    const body = putBody(calls)
    expect(body).toEqual({
      enabled: true,
      config: {
        host: 'smtp.hostinger.com',
        port: 465,
        secure: true,
        user: 'ventas@mi-inmobiliaria.co',
        from: 'ventas@mi-inmobiliaria.co',
      },
      secrets: { pass: 'clave-smtp' },
    })
    // Lo enviado cumple el contrato ESTRICTO de la ruta.
    expect(INTEGRATION_UPDATE_SCHEMAS.email.safeParse(body).success).toBe(true)
  })
})

describe('IntegrationSheet — solo envía lo que la API acepta', () => {
  it('no reenvía claves guardadas que el contrato ya no declara (también anidadas)', async () => {
    const { calls } = stubPut()
    const legacy: IntegrationStatus = {
      ...email,
      config: { ...email.config, consignaciones: true, tls: { rejectUnauthorized: false } },
    }
    renderWithSession(<IntegrationSheet status={legacy} onOpenChange={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(putBody(calls)).toBeDefined())
    const body = putBody(calls)
    expect(body?.config).not.toHaveProperty('consignaciones')
    expect(body?.config).not.toHaveProperty('tls')
    expect(INTEGRATION_UPDATE_SCHEMAS.email.safeParse(body).success).toBe(true)
  })
})

describe('IntegrationSheet — Wasi y Notion', () => {
  const wasi: IntegrationStatus = {
    kind: 'wasi',
    label: 'Wasi (CRM inmobiliario)',
    enabled: true,
    config: {
      api_url: 'https://api.wasi.co/v1',
      id_company: '77',
      defaults: { id_country: 1, id_region: 2 },
      sync_enabled: true,
      cities: { Bello: { id_region: 2, id_city: 9 } },
    },
    secretsSet: ['token'],
    configured: true,
    source: 'tenant',
    updatedAt: NOW,
  }

  it('edita los ids de catálogo anidados y conserva lo que no tiene campo (sincronización, ciudades)', async () => {
    const { calls } = stubApi({
      'PUT /v1/integrations/:kind': (c) => ({ body: { ...wasi, ...(c.body as object) } }),
    })
    renderWithSession(<IntegrationSheet status={wasi} onOpenChange={() => {}} />)
    expect(
      await screen.findByText(/nunca datos del propietario ni la ubicación exacta/),
    ).toBeTruthy()
    expect((screen.getByLabelText('ID de región en Wasi') as HTMLInputElement).value).toBe('2')
    await userEvent.type(screen.getByLabelText('ID de ciudad en Wasi'), '3')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(putBody(calls)).toBeDefined())
    expect(putBody(calls)?.config).toEqual({
      api_url: 'https://api.wasi.co/v1',
      id_company: '77',
      defaults: { id_country: 1, id_region: 2, id_city: 3 },
      sync_enabled: true,
      cities: { Bello: { id_region: 2, id_city: 9 } },
    })
  })

  it('Notion pide las dos bases, avisa que envía datos de los propietarios y acepta el enlace pegado', async () => {
    const { calls } = stubPut()
    renderWithSession(
      <IntegrationSheet
        status={{
          ...wasi,
          kind: 'notion',
          label: 'Notion',
          config: {},
          secretsSet: [],
          configured: false,
          source: 'none',
        }}
        onOpenChange={() => {}}
      />,
    )
    const props = await screen.findByLabelText('ID de la base «Propiedades»')
    expect(screen.getByLabelText('ID de la base «Propietarios»')).toBeTruthy()
    expect(screen.getByText(/transmisión de datos personales a un tercero/)).toBeTruthy()
    // Dónde conseguir el token (enlace oficial) y la columna de relación en «avanzadas».
    expect(screen.getByRole('link', { name: /integraciones de Notion/ })).toBeTruthy()
    expect(screen.queryByLabelText(/Columna de relación/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /Opciones avanzadas/ }))
    expect(await screen.findByLabelText(/Columna de relación/)).toBeTruthy()

    await userEvent.type(
      props,
      'https://www.notion.so/mi-equipo/Propiedades-0123456789abcdef0123456789ABCDEF?v=fedcba9876543210fedcba9876543210',
    )
    await userEvent.type(
      screen.getByLabelText('ID de la base «Propietarios»'),
      'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
    )
    await userEvent.type(screen.getByLabelText('Token de integración'), 'ntn_token_de_prueba')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(putBody(calls)).toBeDefined())
    expect(putBody(calls)).toEqual({
      enabled: true,
      config: {
        database_id: '0123456789abcdef0123456789abcdef',
        owners_database_id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
      },
      secrets: { token: 'ntn_token_de_prueba' },
    })
  })
})

describe('IntegrationSheet — avanzadas cerradas y valores por defecto', () => {
  it('Wasi: la URL de la API tiene valor por defecto y va en «Opciones avanzadas»', async () => {
    stubPut()
    renderWithSession(
      <IntegrationSheet
        status={{
          kind: 'wasi',
          label: 'Wasi (CRM inmobiliario)',
          enabled: false,
          config: {},
          secretsSet: [],
          configured: false,
          source: 'none',
          updatedAt: null,
        }}
        onOpenChange={() => {}}
      />,
    )
    expect(await screen.findByLabelText('ID de compañía')).toBeTruthy()
    expect(screen.queryByLabelText('URL de la API')).toBeNull()
    // Al conectar por primera vez no hay interruptor: queda habilitada.
    expect(screen.queryByRole('switch', { name: 'Integración habilitada' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /Opciones avanzadas/ }))
    expect(((await screen.findByLabelText('URL de la API')) as HTMLInputElement).value).toBe(
      'https://api.wasi.co/v1',
    )
    expect(screen.getByLabelText(/ID de moneda en Wasi/)).toBeTruthy()
  })
})
