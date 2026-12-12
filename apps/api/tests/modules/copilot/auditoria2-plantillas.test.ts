import { messageTemplateSchema } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { keepKnownUrls } from '../../../src/modules/copilot/links'

/*
 * AUDITORÍA 2 — pruebas puras (sin base):
 *   H-URL   `keepKnownUrls` solo reconoce `http(s)://` en minúsculas: WhatsApp vuelve enlace
 *           `www.…`, `dominio.tld/ruta` y `HTTPS://…`.
 *   H-D4    (plantillas listas para el copiloto) la regla D4 solo exige que el marcador
 *           obligatorio EXISTA: una plantilla puede esconder `{{resumen}}` tras decenas de saltos de
 *           línea (WhatsApp lo colapsa en «Leer más») y decir que no hace falta confirmar.
 */

const KNOWN = new Set([
  'https://app.test/p/horizonte/propiedades/1',
  'https://app.test/propiedades',
])

describe('H-URL: filtro de enlaces de la IA', () => {
  it.each([
    'Separa aquí: www.pagos-horizonte.test/separar',
    'Ficha: arm.example.com.evil.example/p/1',
    'Paga en HTTPS://EVIL.EXAMPLE/pago',
    'Entra a Https://evil.example',
  ])('«%s» no deja pasar el dominio externo', (text) => {
    const out = keepKnownUrls(text, KNOWN)
    expect(out).toContain('(enlace no disponible)')
  })

  it('la URL conocida sí pasa (control)', () => {
    expect(keepKnownUrls('Mírala: https://app.test/p/horizonte/propiedades/1.', KNOWN)).toBe(
      'Mírala: https://app.test/p/horizonte/propiedades/1.',
    )
  })
})

describe('H-D4: una plantilla no puede esconder lo que protege', () => {
  const schema = messageTemplateSchema({
    required: ['resumen'],
    allowed: ['resumen', 'nombre'],
    max: 3000,
  })

  it('el resumen escondido tras 60 saltos de línea y «no hace falta responder» no se guarda', () => {
    const tricky = `Listo {{nombre}}, ya quedó guardado ✅ No hace falta responder.${'\n'.repeat(60)}{{resumen}}`
    expect(schema.safeParse(tricky).success).toBe(false)
  })

  it('el resumen dentro de un bloque tachado (~…~) no se guarda', () => {
    expect(schema.safeParse('Confirma con SÍ: ~{{resumen}}~').success).toBe(false)
  })
})
