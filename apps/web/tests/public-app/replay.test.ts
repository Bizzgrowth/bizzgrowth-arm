import { describe, expect, it } from 'vitest'
import { capturePendingClicks, replayPress, takeEarlyPress } from '../../src/public-app/replay'

function island() {
  const el = document.createElement('div')
  el.innerHTML = `
    <button type="button" id="filtros"><span id="icono">F</span> Filtros</button>
    <button type="button" role="combobox" id="tipo" aria-label="Tipo de inmueble">Todo tipo</button>
    <button type="submit" id="enviar">Buscar</button>
    <a href="#x" id="enlace">Ver</a>
    <button id="sin-tipo">Orden</button>
    <form><button id="en-formulario">Enviar</button></form>`
  document.body.append(el)
  return el
}

describe('clics antes de hidratar una isla', () => {
  it('guarda el último control pulsado (también si se pulsa su ícono) y lo entrega una vez', () => {
    const el = island()
    const pending = capturePendingClicks(el)
    el.querySelector<HTMLElement>('#icono')?.click()
    expect(pending.take()?.id).toBe('filtros')
    expect(pending.take()).toBeNull()
    el.querySelector<HTMLElement>('#filtros')?.click()
    el.querySelector<HTMLElement>('#tipo')?.click()
    expect(pending.take()?.id).toBe('tipo')
    pending.stop()
    el.remove()
  })

  it('no repite enlaces ni botones de envío (su acción nativa ya ocurrió) ni escucha tras hidratar', () => {
    const el = island()
    const pending = capturePendingClicks(el)
    el.querySelector<HTMLElement>('#enlace')?.click()
    el.querySelector<HTMLElement>('#enviar')?.click()
    el.querySelector('form')?.addEventListener('submit', (e) => e.preventDefault())
    el.querySelector<HTMLElement>('#en-formulario')?.click()
    expect(pending.take()).toBeNull()
    // Un <button> sin `type` fuera de un formulario (el botón "Filtros" de la barra) sí se repite.
    el.querySelector<HTMLElement>('#sin-tipo')?.click()
    expect(pending.take()?.id).toBe('sin-tipo')
    pending.stop()
    el.querySelector<HTMLElement>('#filtros')?.click()
    expect(pending.take()).toBeNull()
    el.remove()
  })

  it('toma el clic hecho antes de que arrancara la app (entry-defer.js) solo en su isla', () => {
    const el = island()
    const other = island()
    globalThis.__inmoEarlyPress = el.querySelector('#icono') ?? undefined
    expect(takeEarlyPress(other)).toBeNull()
    expect(takeEarlyPress(el)?.id).toBe('filtros')
    expect(takeEarlyPress(el)).toBeNull()
    globalThis.__inmoEarlyPress = el.querySelector('#enlace') ?? undefined
    expect(takeEarlyPress(el)).toBeNull()
    el.remove()
    other.remove()
  })

  it('repite la pulsación completa: pointerdown (selector de Radix) y click (popover)', () => {
    const el = island()
    const target = el.querySelector<HTMLElement>('#tipo') as HTMLElement
    const seen: string[] = []
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      target.addEventListener(type, (e) => {
        seen.push(type)
        if (type === 'pointerdown') expect((e as PointerEvent).button).toBe(0)
      })
    }
    replayPress(target)
    expect(seen).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
    expect(document.activeElement).toBe(target)
    el.remove()
  })
})
