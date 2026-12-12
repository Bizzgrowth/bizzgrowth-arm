import { publicPropertySchema } from '@inmobiliaria/contracts'
import { render, screen } from '@testing-library/react'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PropertyGallery } from '@/features/public-catalog/property-gallery'
import { api } from '@/lib/api-client'
import { publicHandlers } from '@/mocks/handlers/public'
import { properties } from '@/mocks/handlers/public/catalog-data'

/*
 * Aviso «Foto editada con IA» en la ficha pública: solo sobre las fotos marcadas (la API
 * manda `aiEdited` únicamente si la inmobiliaria lo activó), legible para lectores de pantalla.
 */

const server = setupServer(...publicHandlers)
beforeAll(() => server.listen())
afterAll(() => server.close())

const images = Array.from({ length: 5 }, (_, i) => `/media/t/f${i}/image.webp`)

describe('aviso «Foto editada con IA»', () => {
  it('va sobre la principal y las miniaturas editadas; las demás quedan limpias', () => {
    render(
      <PropertyGallery
        images={images}
        title="Casa"
        aiEdited={new Set([images[0] as string, images[2] as string])}
      />,
    )
    expect(screen.getByText('Foto editada con IA')).toBeTruthy()
    expect(screen.getAllByText('Editada con IA')).toHaveLength(1)
    expect(
      screen.getByRole('button', {
        name: 'Ver las 5 fotos de la galería (la primera, editada con IA)',
      }),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ver foto 3 de 5 (editada con IA)' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ver foto 2 de 5' })).toBeTruthy()
  })

  it('sin fotos editadas no aparece nada', () => {
    render(<PropertyGallery images={images} title="Casa" />)
    expect(screen.queryByText(/editada con IA/i)).toBeNull()
  })

  it('el mock público solo manda `aiEdited` si la inmobiliaria activó el aviso', async () => {
    const id = properties[0]?.id ?? ''
    const on = await api.get(`/public/catalog/demo/properties/${id}`, {
      schema: publicPropertySchema,
    })
    expect(on.media.filter((m) => m.aiEdited)).toHaveLength(2)
    const off = await api.get(`/public/catalog/andina-propiedades/properties/${id}`, {
      schema: publicPropertySchema,
    })
    expect(off.media.some((m) => m.aiEdited)).toBe(false)
  })
})
