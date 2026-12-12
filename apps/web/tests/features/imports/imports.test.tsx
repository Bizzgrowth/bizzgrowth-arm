import {
  type DataImport,
  dataImportSchema,
  type ImportPreview,
  importPreviewSchema,
  paginatedSchema,
  type UserRole,
} from '@inmobiliaria/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { api } from '@/lib/api-client'
import { API_BASE } from '@/lib/env'
import { queryKeys } from '@/lib/query-keys'
import { importsHandlers } from '@/mocks/handlers/imports'
import { ImportButton } from '../../../src/features/imports/components/import-button'
import { MappingStep } from '../../../src/features/imports/components/mapping-step'
import { ReviewStep } from '../../../src/features/imports/components/review-step'
import { validateImportSearch } from '../../../src/features/imports/search'
import { axeViolations } from '../../support/axe'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'

/*
 * Asistente de importación. Paridad de permisos del botón "Importar", mocks que cumplen
 * los contratos, mapeo accesible y la declaración de autorización obligatoria de los leads.
 */

const server = setupServer(...importsHandlers)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const RULES = ['label', 'aria-valid-attr-value', 'button-name', 'aria-allowed-attr', 'list']

async function renderAs(role: UserRole, ui: React.ReactNode) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  return renderWithRouter(ui, { queryClient })
}

async function uploadCsv(entity: 'properties' | 'leads', csv: string): Promise<DataImport> {
  const form = new FormData()
  form.set('entity', entity)
  form.set('file', new File([csv], 'datos.csv', { type: 'text/csv' }))
  return api.post('/v1/imports', form, { schema: dataImportSchema })
}

describe('botón "Importar" (paridad con la matriz)', () => {
  it.each([
    ['admin', true],
    ['agent', true],
    ['read_only', false],
  ] as const)('%s → visible: %s', async (role, visible) => {
    await renderAs(role, <ImportButton entity="leads" />)
    const link = screen.queryByRole('link', { name: 'Importar' })
    expect(Boolean(link)).toBe(visible)
    if (link) expect(link.getAttribute('href')).toBe('/imports?entity=leads')
  })

  it('la URL se valida: entidad desconocida → propiedades; id solo si es uuid', () => {
    expect(validateImportSearch({ entity: 'usuarios', id: 'x' })).toEqual({ entity: 'properties' })
    const id = crypto.randomUUID()
    expect(validateImportSearch({ entity: 'owners', id })).toEqual({ entity: 'owners', id })
  })
})

describe('mocks ↔ contratos', () => {
  it('subir, listar, previsualizar y confirmar responden con el contrato', async () => {
    const imp = await uploadCsv(
      'properties',
      'Título;Tipo;Ciudad;Departamento\nCasa;Casa;Cali;Valle\n',
    )
    expect(imp.mapping).toMatchObject({ title: 0, propertyType: 1, city: 2, state: 3 })
    const list = await api.get('/v1/imports', {
      query: { entity: 'properties' },
      schema: paginatedSchema(dataImportSchema),
    })
    expect(list.items.some((i) => i.id === imp.id)).toBe(true)
    const preview = await api.post(
      `/v1/imports/${imp.id}/preview`,
      { mapping: imp.mapping },
      { schema: importPreviewSchema },
    )
    expect(preview.totalRows).toBe(1)
    const confirmed = await api.post(
      `/v1/imports/${imp.id}/confirm`,
      { mapping: imp.mapping },
      { schema: dataImportSchema },
    )
    expect(confirmed.status).toBe('queued')
    await api.post(`/v1/imports/${imp.id}/cancel`, {}, { schema: dataImportSchema })
  })
})

describe('paso de columnas', () => {
  it('cada selector tiene nombre accesible y se puede cambiar la columna', async () => {
    const imp = await uploadCsv(
      'properties',
      'Nombre del aviso;Tipo;Ciudad\nCasa linda;Casa;Cali\n',
    )
    let mapping = imp.mapping
    const { container } = await renderAs(
      'agent',
      <MappingStep
        imp={imp}
        mapping={mapping}
        onChange={(m) => {
          mapping = m
        }}
        onRestart={() => {}}
        onPreviewed={() => {}}
      />,
    )
    expect(screen.getByRole('combobox', { name: 'Título' })).toBeTruthy()
    expect(
      screen.getByRole('combobox', { name: 'Departamento' }).getAttribute('aria-invalid'),
    ).toBe('true')
    expect(screen.getByText(/Falta asignar: .*Departamento/)).toBeTruthy()
    expect(await axeViolations(container, RULES)).toEqual([])
  })
})

describe('paso de revisión (leads, Ley 1581)', () => {
  const preview: ImportPreview = {
    totalRows: 3,
    validRows: 2,
    invalidRows: 1,
    duplicatesInFile: 0,
    existing: 0,
    excluded: 1,
    missingRequired: [],
    errors: [
      { row: 3, field: 'phone', message: 'Contacto excluido: el titular revocó la autorización' },
    ],
    errorsTruncated: false,
  }

  it('sin la declaración no se confirma; con ella se envía `dataAuthorization: true`', async () => {
    const imp = await uploadCsv(
      'leads',
      'Nombre;Celular\nAna;3001112233\nLuis;3002223344\nEva;3003334455\n',
    )
    let body: Record<string, unknown> | null = null
    server.use(
      http.post(`${API_BASE}/v1/imports/:id/confirm`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(
          { success: true, data: { ...imp, status: 'queued' } },
          { status: 202 },
        )
      }),
    )
    const { container } = await renderAs(
      'agent',
      <ReviewStep imp={imp} mapping={imp.mapping} preview={preview} onBack={() => {}} />,
    )
    expect(screen.getByText('Contacto excluido: el titular revocó la autorización')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /Importar 2 filas/ }))
    expect(await screen.findByText(/Confirma que tienes la autorización/)).toBeTruthy()
    expect(body).toBeNull()

    await userEvent.click(
      screen.getByRole('checkbox', { name: /Tengo la autorización del titular/ }),
    )
    await userEvent.click(screen.getByRole('radio', { name: /Actualizarlos/ }))
    await userEvent.click(screen.getByRole('button', { name: /Importar 2 filas/ }))
    await waitFor(() => expect(body).not.toBeNull())
    expect(body).toMatchObject({ dataAuthorization: true, duplicateMode: 'update' })
    expect(await axeViolations(container, RULES)).toEqual([])
  })
})
