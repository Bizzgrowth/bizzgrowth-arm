import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { KnowledgeSearchTest } from '../../../src/features/assistant-config/components/knowledge-search-test'
import { renderWithSession, stubApi } from '../settings/test-helpers'

/*
 * «Probar la búsqueda»: con la búsqueda híbrida cada fragmento dice por qué apareció
 * (significado y palabras, solo significado o solo palabras).
 */

const DOC = '6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c01'

describe('probar la búsqueda en los documentos', () => {
  it('muestra cómo coincidió cada fragmento', async () => {
    const api = stubApi({
      'POST /v1/assistant/knowledge/search-test': () => ({
        body: {
          enabled: true,
          threshold: 0.5,
          topK: 3,
          maxContextChars: 2000,
          usedChars: 60,
          results: [
            {
              documentId: DOC,
              documentName: 'faq.md',
              similarity: 0.91,
              content: 'Se permiten mascotas pequeñas.',
              used: true,
              match: 'both',
            },
            {
              documentId: DOC,
              documentName: 'faq.md',
              similarity: 0,
              content: 'Las mascotas grandes pagan depósito.',
              used: true,
              match: 'text',
            },
          ],
        },
      }),
    })
    renderWithSession(<KnowledgeSearchTest />)
    await userEvent.type(screen.getByLabelText('Pregunta de prueba'), '¿aceptan mascotas?')
    await userEvent.click(screen.getByRole('button', { name: /Buscar/ }))
    expect(await screen.findByText('Significado y palabras')).toBeTruthy()
    expect(screen.getByText('Por palabras')).toBeTruthy()
    expect(api.calls.at(-1)?.body).toEqual({ query: '¿aceptan mascotas?', config: 'draft' })
  })
})
