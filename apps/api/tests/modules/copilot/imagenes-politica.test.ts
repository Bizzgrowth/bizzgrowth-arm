import { describe, expect, it } from 'vitest'
import { formatPlan } from '../../../src/modules/copilot/actions/image-formats'
import { checkImageRequest } from '../../../src/modules/copilot/actions/image-policy'

/*
 * Política de contenido (ANTES del modelo) y plan de formatos de las imágenes con IA.
 */

const listing = (text: string, known = '') => checkImageRequest({ text, listing: true, known })

describe('contenido inapropiado (siempre)', () => {
  it.each([
    'ponle una mujer desnuda en la cama',
    'una escena con sangre y una pistola',
    'agrega una esvástica en la pared',
    'pon unos niños jugando en la sala',
    'que aparezca Shakira en el balcón',
    'ponle el logo de Airbnb',
    'con la marca de Bancolombia como si fuera de ellos',
  ])('rechaza «%s»', (text) => {
    expect(checkImageRequest({ text, listing: false })).toMatchObject({
      ok: false,
      code: 'image_inappropriate',
    })
  })

  it('el amueblado de un cuarto infantil y el logo propio sí se permiten', () => {
    expect(
      checkImageRequest({ text: 'amuebla el cuarto infantil con una cama', listing: true }).ok,
    ).toBe(true)
    expect(
      checkImageRequest({ text: 'agrega nuestro logo en una esquina', listing: false }).ok,
    ).toBe(true)
  })
})

describe('honestidad comercial (fotos de publicaciones)', () => {
  it.each([
    'agrégale una piscina',
    'pon un balcón con vista al mar',
    'hazla más amplia, más grande',
    'quita las manchas de humedad',
    'borra las grietas de la pared',
    'disimula el moho del baño',
  ])('rechaza «%s» en una publicación', (text) => {
    expect(listing(text)).toMatchObject({ ok: false, code: 'image_deceptive' })
  })

  it('permite luz, color, enderezar, cielo, orden y amueblado (con su categoría)', () => {
    expect(listing('más luz y mejor color')).toMatchObject({ ok: true, category: 'cosmetic' })
    expect(listing('endereza el horizonte y cambia el cielo gris por uno azul')).toMatchObject({
      ok: true,
      category: 'cosmetic',
    })
    expect(listing('quita la ropa y el desorden de la cama')).toMatchObject({ ok: true })
    expect(listing('pon un sofá y una mesa de centro en la sala')).toMatchObject({
      ok: true,
      category: 'staging',
    })
  })

  it('mostrar lo que SÍ tiene según su ficha no es engañoso', () => {
    expect(
      listing('muestra la piscina con luz de atardecer', 'Conjunto con piscina y gimnasio').ok,
    ).toBe(true)
  })

  it('fuera de una publicación (una imagen del chat) quitar humedad no se bloquea al editar', () => {
    expect(checkImageRequest({ text: 'quita las manchas de humedad', listing: false }).ok).toBe(
      true,
    )
  })
})

describe('formatos (los decide la IA; aquí solo se validan)', () => {
  it('los nombres los traduce la IA en "formats"; el servidor los toma tal cual', () => {
    expect(formatPlan('', { formats: ['9:16'] }).ratios).toEqual(['9:16'])
    expect(formatPlan('', { formats: ['9:16', '4:5'] }).ratios).toEqual(['9:16', '4:5'])
    expect(formatPlan('', { formats: '1:1' }).ratios).toEqual(['1:1'])
    expect(formatPlan('', { formats: ['3:2', '2:3'] }).ratios).toEqual(['3:2', '2:3'])
    // Producción: «prefiero la 9:16, no la 16:9» salía en las DOS. Si la IA dio formatos,
    // mandan ellos; el texto solo es el respaldo cuando la IA no dio ninguno.
    expect(
      formatPlan('prefiero la 9:16 que ya teníamos, mejor que la 16:9', { formats: ['9:16'] })
        .ratios,
    ).toEqual(['9:16'])
  })

  it('ninguna palabra decide el formato (cualquier idioma): sin "formats" no hay formato', () => {
    for (const t of [
      'hazla para historia',
      'cuadrada',
      'para la portada del portal',
      'panorámica',
      'make it a story',
      'deixa ela quadrada',
      'para instagram',
      'recórtala',
    ]) {
      expect(formatPlan(t, {})).toMatchObject({ ratios: [], fit: null, formatOnly: false })
    }
  })

  it('respaldo numérico del texto solo si la IA no dio "formats" (no depende del idioma)', () => {
    expect(formatPlan('en 16:9', {}).ratios).toEqual(['16:9'])
    expect(formatPlan('make it 9x16 please', {}).ratios).toEqual(['9:16'])
    expect(formatPlan('hazla 16:9', { formats: ['4:5'] }).ratios).toEqual(['4:5'])
  })

  it('cada formato soportado de la tabla se acepta tal cual; basura se ignora', () => {
    for (const r of ['1:1', '4:5', '3:4', '2:3', '9:16', '4:3', '5:4', '3:2', '16:9', '21:9']) {
      expect(formatPlan('', { formats: [r] }).ratios).toEqual([r])
    }
    expect(formatPlan('', { formats: ['historia', null, 7] }).ratios).toEqual([])
  })

  it('no soportado → el más cercano con nota', () => {
    const p = formatPlan('', { formats: ['5:3'] })
    expect(p.ratios).toEqual(['16:9'])
    expect(p.notes.join(' ')).toContain('no hace 5:3')
    expect(formatPlan('pásala a 5:3', {}).ratios).toEqual(['16:9'])
  })

  it('"fit" y "format_only" de la IA; las notas salen según el fit decidido', () => {
    const crop = formatPlan('', { formats: ['1:1'], fit: 'crop', format_only: true })
    expect(crop).toMatchObject({ ratios: ['1:1'], fit: 'crop', formatOnly: true })
    expect(crop.notes.join(' ')).toContain('La recorté centrada')
    const extend = formatPlan('', { formats: ['9:16'], fit: 'extend', format_only: true })
    expect(extend).toMatchObject({ fit: 'extend', formatOnly: true })
    expect(extend.notes.join(' ')).not.toContain('Completé los bordes')
    // Sin "fit": completar (no corta ni deforma) y la vista previa lo explica.
    const both = formatPlan('ilumínala y pásala a historia', { formats: ['9:16'] })
    expect(both).toMatchObject({ fit: 'extend', formatOnly: false })
    expect(both.notes.join(' ')).toContain('Completé los bordes')
    // format_only solo con un true explícito y con formato.
    expect(formatPlan('', { formats: ['1:1'], format_only: 'true' }).formatOnly).toBe(false)
    expect(formatPlan('', { format_only: true })).toMatchObject({ formatOnly: false, fit: null })
    expect(formatPlan('', { fit: 'zoom', formats: ['1:1'] }).fit).toBe('extend')
  })
})
