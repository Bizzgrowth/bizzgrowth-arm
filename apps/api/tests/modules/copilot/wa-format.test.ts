import { describe, expect, it } from 'vitest'
import { waFormat } from '../../../src/modules/copilot/wa-format'

/*
 * Red determinista de formato del copiloto:39: respuesta a
 * «¿Qué capacidades tienes…?» toda en una línea). Nunca toca URLs; el texto para clientes no pasa
 * por aquí (turn.ts `forClient`).
 */

const REAL =
  'Te resumo: consulto apartamentos (ficha, fotos y enlace), citas de hoy, mañana, esta semana o el mes, clientes con su estado y asesor, estadísticas del negocio, escalaciones abiertas y quién las lleva. Para cambios te muestro el resumen y lo hago solo con tu SÍ.'

describe('waFormat', () => {
  it('el texto real de producción sale como lista, con el cierre aparte', () => {
    const out = waFormat(REAL)
    const lines = out.split('\n')
    expect(lines[0]).toBe('Te resumo:')
    expect(lines).toContain('• Consulto apartamentos (ficha, fotos y enlace)')
    expect(lines).toContain('• Clientes con su estado y asesor')
    expect(lines).toContain('• Escalaciones abiertas y quién las lleva')
    expect(lines.filter((l) => l.startsWith('• ')).length).toBeGreaterThanOrEqual(6)
    expect(out.endsWith('\n\nPara cambios te muestro el resumen y lo hago solo con tu SÍ.')).toBe(
      true,
    )
  })

  it('Markdown que WhatsApp no muestra: **x** → *x* y sin #', () => {
    expect(waFormat('## Resumen\nEl **406** quedó en **$425.000.000**')).toBe(
      'Resumen\nEl *406* quedó en *$425.000.000*',
    )
  })

  it('nunca toca una URL (ni la parte ni le cambia los asteriscos)', () => {
    const url = 'http://localhost:5180/p/horizonte/propiedad/abc**def**,x'
    expect(waFormat(`Mira: ${url}`)).toBe(`Mira: ${url}`)
    const long = `Te paso los enlaces: uno ${url}, dos ${url}, tres ${url}, cuatro ${url}`
    const out = waFormat(long)
    expect(out.split(url).length - 1).toBe(4)
  })

  it('lo corto o que ya trae saltos de línea queda igual', () => {
    expect(waFormat('Listo, el 406 quedó en 425 millones.')).toBe(
      'Listo, el 406 quedó en 425 millones.',
    )
    const multi = `Hola:\n• a, b, c, d, e ${'x'.repeat(250)}`
    expect(waFormat(multi)).toBe(multi)
  })

  it('largo sin enumeración: párrafos de a dos oraciones', () => {
    const t =
      'El 406 está activo y cuesta 425 millones. Tiene 3 habitaciones y 2 baños. La última visita fue el lunes con Laura Martínez. Jorge Pérez quiere negociar el precio y pidió una segunda visita. Te aviso si escribe de nuevo. Si quieres, te muestro las fotos o agendo otra visita para esta semana.'
    const out = waFormat(t)
    expect(out).toContain('\n\n')
    expect(out.split('\n\n')).toHaveLength(3)
  })
})
