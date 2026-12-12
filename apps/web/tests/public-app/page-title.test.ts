import { afterEach, describe, expect, it } from 'vitest'
import { resetPortalTitleForTests, syncPortalTitle } from '../../src/public-app/page-title'

/*
 * Al hidratar no se pisan el título ni el H1 que generó el servidor (inicio o búsqueda
 * indexable, desde el inventario). Al cambiar los filtros, el título sigue a los filtros y el H1
 * vuelve al del diseño.
 */

const setUrl = (qs: string) => window.history.replaceState(null, '', `/${qs}`)

afterEach(() => {
  resetPortalTitleForTests()
  setUrl('')
  document.body.innerHTML = ''
})

describe('título y H1 del portal (syncPortalTitle)', () => {
  it('con la URL con la que llegó la página: deja el título del servidor', () => {
    setUrl('?operationType=sale&propertyType=apartment&city=Bogot%C3%A1')
    document.title = 'Título del servidor'
    syncPortalTitle()
    expect(document.title).toBe('Título del servidor')
  })

  it('al cambiar los filtros: título de los filtros y H1 original; al volver, el del servidor', () => {
    setUrl('?operationType=sale&propertyType=apartment&city=Bogot%C3%A1')
    document.title = 'Apartamentos en venta en Bogotá · Bizzgrowth ARM'
    document.body.innerHTML =
      '<h1 id="portal-titulo" data-ssr-default="¿Dónde quieres vivir?">Apartamentos en venta en Bogotá</h1>'
    syncPortalTitle()
    setUrl('?operationType=rent&propertyType=house&city=Medell%C3%ADn')
    syncPortalTitle()
    expect(document.title).toBe('Casas en arriendo en Medellín · Bizzgrowth ARM')
    const h1 = document.getElementById('portal-titulo')
    expect(h1?.textContent).toBe('¿Dónde quieres vivir?')
    expect(h1?.hasAttribute('data-ssr-default')).toBe(false)
    setUrl('?operationType=sale&propertyType=apartment&city=Bogot%C3%A1')
    syncPortalTitle()
    expect(document.title).toBe('Apartamentos en venta en Bogotá · Bizzgrowth ARM')
  })

  it('sin filtros tras llegar filtrado: el título nacional del inicio', () => {
    setUrl('?city=Cali')
    document.title = 'Algo'
    syncPortalTitle()
    setUrl('')
    syncPortalTitle()
    expect(document.title).toBe('Bizzgrowth ARM · Inmuebles en venta y arriendo en Colombia')
  })
})
