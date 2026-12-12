import { describe, expect, it } from 'vitest'
import { invalidFailure } from '../../../src/modules/copilot/ai-call'
import {
  bold,
  CONFIRM_HINT,
  fichaText,
  type PropertyRow,
  waSafe,
} from '../../../src/modules/copilot/format'
import type { MemberRow } from '../../../src/modules/copilot/gate'
import { helpText } from '../../../src/modules/copilot/help'
import { keepKnownUrls, publicationLine } from '../../../src/modules/copilot/links'
import type { CopilotScope } from '../../../src/modules/copilot/scope'
import { QUOTE_THE_SUMMARY, yesNotBoundText } from '../../../src/modules/copilot/yes-binding'

/*
 * textos del copiloto que salieron de la primera prueba real del dueño:
 * chat directo sin «citar», asterisco suelto en la ficha, ayuda escaneable, enlaces solo del
 * contexto y mensajes útiles cuando la IA no responde algo válido.
 */

const URL = 'https://app.test/p/horizonte/propiedades/11111111-1111-4111-8111-111111111111'

describe('formato para WhatsApp (punto 4)', () => {
  it('un * _ ~ ` de los datos no abre negrito, cursiva, tachado ni código', () => {
    const s = waSafe('Parqueadero *RV-20 · _Depósito~ `x`')
    expect(s).not.toMatch(/[*~`]/)
    expect(s).toBe('Parqueadero ∗RV-20 · ˍDepósito∼ ˋxˋ')
    // El guion bajo DENTRO de una palabra (correo, usuario) no formatea: se deja.
    expect(waSafe('ana_perez@correo.co')).toBe('ana_perez@correo.co')
    expect(bold('Apto *101*')).toBe('*Apto ∗101∗*')
  })

  it('la ficha neutraliza la descripción y el título, y lleva la línea del enlace', () => {
    const p = {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Apto *101',
      propertyCode: 'PROP-1',
      description: 'Parqueadero *RV-20 · Depósito D-3',
      status: 'active',
      images: [],
      videos: [],
    } as unknown as PropertyRow
    const link = publicationLine(() => URL, p)
    const text = fichaText(p, { link })
    expect(text.split('\n')[0]).toBe('🏠 *Apto ∗101* (PROP-1)')
    expect(text).toContain('Descripción: Parqueadero ∗RV-20 · Depósito D-3')
    expect(text).toContain(`🔗 Ver publicación: ${URL}`)
    // Fuera del negrito del título no queda ningún * suelto.
    expect(text.replace('*Apto ∗101*', '')).not.toContain('*')
  })

  it('sin publicar: dice su estado y no da URL', () => {
    expect(publicationLine(() => null, { id: 'x', status: 'inactive' })).toBe(
      '🔗 No está publicada (estado inactiva).',
    )
    expect(publicationLine(() => null, { id: 'x', status: 'active' })).toContain('catálogo público')
  })
})

describe('confirmar según el tipo de chat (punto 1)', () => {
  it('chat directo: SÍ sin citar; grupo: citando el resumen', () => {
    expect(CONFIRM_HINT(10, false)).toBe(
      'Responde *SÍ* para hacerlo o *NO* para cancelar (vence en 10 min). Si quieres cambiar algo, dímelo aquí mismo.',
    )
    expect(CONFIRM_HINT(10, true)).toContain('Responde *SÍ* citando este mensaje')
  })

  it('Con los emojis de la inmobiliaria, una frase breve según el chat', () => {
    const cfg = { yes: ['🔥'], no: ['🛑'], asReaction: true, asMessage: true }
    expect(CONFIRM_HINT(10, false, cfg)).toBe(
      'Responde *SÍ* para hacerlo o *NO* para cancelar (vence en 10 min). También vale reaccionar o responder con 🔥 o 🛑. Si quieres cambiar algo, dímelo aquí mismo.',
    )
    expect(CONFIRM_HINT(10, true, cfg)).toContain('reaccionar con 🔥 o 🛑, o responder citándolo')
    expect(CONFIRM_HINT(10, true, { ...cfg, asReaction: false, asMessage: false })).toBe(
      CONFIRM_HINT(10, true),
    )
  })

  it('el SÍ que no aplica explica POR QUÉ', () => {
    expect(yesNotBoundText('after_other', false)).toMatch(
      /^Tu SÍ llegó después de otra respuesta mía.*citando el resumen.*o pídemelo de nuevo\. No hice nada todavía\.$/,
    )
    expect(yesNotBoundText('not_quoted', true)).toBe(QUOTE_THE_SUMMARY)
    expect(yesNotBoundText('quoted_other', false)).toContain('no es el resumen del cambio')
    expect(yesNotBoundText('no_summary', false)).toContain('pídemelo de nuevo')
  })
})

describe('enlaces de la IA (punto 3d)', () => {
  it('una URL que no está en el contexto se quita; las conocidas quedan', () => {
    const known = new Set([URL])
    expect(keepKnownUrls(`Aquí está: ${URL}.`, known)).toBe(`Aquí está: ${URL}.`)
    expect(keepKnownUrls('Mira https://arm.example.com/propiedades', known)).toBe(
      'Mira (enlace no disponible)',
    )
  })

  it('auditoría 2: dominio propio por host exacto; correos, cifras y texto normal intactos', () => {
    const known = new Set([URL])
    // Otra ruta del dominio propio (también sin esquema o en mayúsculas) sí pasa.
    expect(keepKnownUrls('Ver https://app.test/propiedades', known)).toBe(
      'Ver https://app.test/propiedades',
    )
    expect(keepKnownUrls('APP.TEST/p/x y HTTPS://APP.TEST/y', known)).toBe(
      'APP.TEST/p/x y HTTPS://APP.TEST/y',
    )
    // Un subdominio o un dominio que solo EMPIEZA igual no pasa.
    expect(keepKnownUrls('app.test.evil.example/p', known)).toBe('(enlace no disponible)')
    expect(keepKnownUrls('pagos.app.test/x', known)).toBe('(enlace no disponible)')
    const plain =
      'Escríbele a carlos.perez@correo.test o ana@x.co. Mide 73.5 m², vale $300.000.000; p. ej. el 101.'
    expect(keepKnownUrls(plain, known)).toBe(plain)
  })
})

describe('respuesta inválida de la IA (punto 2)', () => {
  it('mensaje útil según el motivo, siempre «no hice ningún cambio»', () => {
    expect(invalidFailure('unknown_ref').message).toContain('No identifiqué a cuál apartamento')
    expect(invalidFailure('action_not_allowed').message).toContain('Escribe «ayuda»')
    expect(invalidFailure('bad_json').message).toContain('pídemelas una por una')
    for (const r of ['unknown_ref', 'bad_json', null] as const) {
      expect(invalidFailure(r)).toMatchObject({ code: 'ai_invalid' })
      expect(invalidFailure(r).message).toContain('No hice ningún cambio.')
    }
  })
})

describe('ayuda escaneable (punto 5)', () => {
  const scope = (admin: boolean) =>
    ({
      teamUser: admin ? { id: 'u', role: 'admin', name: 'Dueño' } : null,
      can: () => true,
      linkedUserGone: false,
      effectiveRole: admin ? 'admin' : 'agent',
    }) as unknown as CopilotScope
  const member = (canEdit: boolean) => ({ id: 'm', canEdit, canQuery: true }) as MemberRow

  it('por tema, 1 consulta + 1 cambio, y al final «Pídeme lo que necesites»', () => {
    const text = helpText(member(true), { group: false, scope: scope(true) })
    for (const t of [
      'Apartamentos y fotos',
      'Citas',
      'Clientes y chats',
      'Leads',
      'Propietarios',
    ]) {
      expect(text).toContain(`*${t}*`)
    }
    expect(text.trim().split('\n').at(-1)).toBe('Pídeme lo que necesites en tus palabras.')
    // + «Empleado IA y configuración» (1 consulta + 1 cambio): sigue escaneable.
    expect(text).toContain('*Empleado IA y configuración*')
    expect(text.match(/^• /gm)?.length).toBeLessThanOrEqual(14)
    // Chat directo: no pide citar.
    expect(text).toContain('si respondes *SÍ* (10 min)')
    expect(text).not.toContain('citando')
    const group = helpText(member(true), { group: true, scope: scope(true) })
    expect(group).toContain('citando ese resumen')
    expect(group).toContain('mencionándome')
  })

  it('«solo consultar»: sin cambios ni datos de propietarios', () => {
    const text = helpText(member(false), { group: false, scope: scope(true) })
    expect(text).not.toContain('cambia las habitaciones')
    expect(text).not.toContain('Propietarios')
    expect(text).toContain('Solo consultar')
  })
})
