import { describe, expect, it } from 'vitest'
import {
  assistantMenusConfigSchema,
  defaultAssistantMenusConfig,
  META_INTERACTIVE_LIMITS,
  messageTemplateSchema,
  metaBodyFits,
  metaInteractive,
  numberedMenuText,
  restoreMenuBlock,
  templateMarkers,
  withOfficialFormat,
} from '../src'

const opts = (n: number, title = (i: number) => `Opción ${i + 1}`) =>
  Array.from({ length: n }, (_, i) => ({ id: `menu:o${i}`, title: title(i) }))

describe('configuración de menús', () => {
  it('trae valores por defecto completos y válidos', () => {
    const d = defaultAssistantMenusConfig()
    expect(d.enabled).toBe(true)
    expect(d.menus.after_property.options.map((o) => o.title)).toEqual([
      'Agendar visita',
      'Ver más fotos',
      'Hablar con un asesor',
    ])
    expect(d.menus.offer_slots.max_options).toBe(3)
    expect(d.qr.numbering).toBe('emoji')
    expect(d.official.list_button).toBe('Ver opciones')
  })

  it('con 3 opciones (botones) exige ≤ 20 caracteres; con 4+ (lista) ≤ 24', () => {
    const long = 'Agendar una visita ya' // 21
    const three = assistantMenusConfigSchema.safeParse({
      menus: {
        after_property: {
          options: [
            { action: 'schedule_visit', title: long },
            { action: 'more_photos', title: 'Fotos' },
          ],
        },
      },
    })
    expect(three.success).toBe(false)
    expect(three.error?.issues[0]?.path).toEqual(['menus', 'after_property', 'options', 0, 'title'])
    expect(three.error?.issues[0]?.message).toMatch(/botón: máximo 20/)
    const four = assistantMenusConfigSchema.safeParse({
      menus: {
        after_property: {
          options: [
            { action: 'schedule_visit', title: long },
            { action: 'more_photos', title: 'Fotos' },
            { action: 'see_video', title: 'Video' },
            { action: 'talk_to_advisor', title: 'Asesor' },
          ],
        },
      },
    })
    expect(four.success).toBe(true)
    const tooLong = assistantMenusConfigSchema.safeParse({
      menus: {
        closing: {
          options: [
            { action: 'schedule_visit', title: 'x'.repeat(25) },
            { action: 'more_photos', title: 'a' },
            { action: 'see_video', title: 'b' },
            { action: 'catalog', title: 'c' },
          ],
        },
      },
    })
    expect(tooLong.success).toBe(false)
  })

  it('rechaza acciones o textos repetidos, encabezado > 60 y botón de lista > 20', () => {
    const dup = assistantMenusConfigSchema.safeParse({
      menus: {
        after_property: {
          options: [
            { action: 'schedule_visit', title: 'Agendar' },
            { action: 'schedule_visit', title: 'Otra' },
          ],
        },
      },
    })
    expect(dup.success).toBe(false)
    const sameTitle = assistantMenusConfigSchema.safeParse({
      menus: {
        after_property: {
          options: [
            { action: 'schedule_visit', title: 'Ver' },
            { action: 'more_photos', title: 'ver' },
          ],
        },
      },
    })
    expect(sameTitle.success).toBe(false)
    expect(
      assistantMenusConfigSchema.safeParse({ official: { header: 'x'.repeat(61) } }).success,
    ).toBe(false)
    expect(
      assistantMenusConfigSchema.safeParse({ official: { list_button: 'x'.repeat(21) } }).success,
    ).toBe(false)
    expect(
      assistantMenusConfigSchema.safeParse({ menus: { offer_slots: { max_options: 11 } } }).success,
    ).toBe(false)
  })

  it('una acción fuera del catálogo no se acepta (nada de opciones inventadas)', () => {
    const r = assistantMenusConfigSchema.safeParse({
      menus: { after_property: { options: [{ action: 'pay_now', title: 'Pagar' }] } },
    })
    expect(r.success).toBe(false)
  })

  it('restaurar un bloque deja los demás como estaban', () => {
    const cfg = assistantMenusConfigSchema.parse({
      qr: { numbering: 'number' },
      menus: { after_property: { intro: 'Hola' } },
    })
    const r = restoreMenuBlock(cfg, 'after_property')
    expect(r.menus.after_property.intro).toBe('¿Qué te gustaría hacer?')
    expect(r.qr.numbering).toBe('number')
    expect(restoreMenuBlock(cfg, 'qr').qr.numbering).toBe('emoji')
  })
})

describe('armado por proveedor', () => {
  it('Meta: ≤ 3 opciones = botones de respuesta con ids', () => {
    const m = metaInteractive({ body: 'Hola', options: opts(3) })
    expect(m.type).toBe('button')
    if (m.type !== 'button') return
    expect(m.action.buttons).toHaveLength(3)
    expect(m.action.buttons[0]).toEqual({
      type: 'reply',
      reply: { id: 'menu:o0', title: 'Opción 1' },
    })
  })

  it('Meta: 4–10 = lista; más de 10 se recorta a 10', () => {
    const m = metaInteractive({ body: 'Elige', options: opts(12), button: 'Ver opciones' })
    expect(m.type).toBe('list')
    if (m.type !== 'list') return
    expect(m.action.sections[0]?.rows).toHaveLength(10)
    expect(m.action.button).toBe('Ver opciones')
  })

  it('Meta: recorta títulos al límite conservando el id y los deja únicos', () => {
    const long = 'Hablar con un asesor comercial'
    const m = metaInteractive({
      body: 'x',
      options: [
        { id: 'menu:a', title: long },
        { id: 'menu:b', title: `${long} 2` },
      ],
    })
    if (m.type !== 'button') throw new Error('debían ser botones')
    const titles = m.action.buttons.map((b) => b.reply.title)
    for (const t of titles) expect([...t].length).toBeLessThanOrEqual(20)
    expect(new Set(titles).size).toBe(2)
    expect(m.action.buttons.map((b) => b.reply.id)).toEqual(['menu:a', 'menu:b'])
    const list = metaInteractive({
      body: 'x',
      options: opts(5, () => 'Apartamento 302 Edificio Mirador del Parque Chía'),
    })
    if (list.type !== 'list') throw new Error('debía ser lista')
    for (const r of list.action.sections[0]?.rows ?? []) {
      expect([...r.title].length).toBeLessThanOrEqual(META_INTERACTIVE_LIMITS.list.title)
    }
  })

  it('Meta: `kind: list` fuerza la lista aunque sean 2 y aplica encabezado/pie', () => {
    const m = metaInteractive(
      withOfficialFormat(
        { body: 'Horarios', options: opts(2), kind: 'list' },
        { header: 'ARM', footer: 'Pie', list_button: 'Ver horarios' },
      ),
    )
    expect(m.type).toBe('list')
    expect(m.header).toEqual({ type: 'text', text: 'ARM' })
    expect(m.footer).toEqual({ text: 'Pie' })
  })

  it('el cuerpo de botones es ≤ 1024 y el de lista ≤ 4096', () => {
    expect(metaBodyFits('x'.repeat(1024), 3)).toBe(true)
    expect(metaBodyFits('x'.repeat(1025), 3)).toBe(false)
    expect(metaBodyFits('x'.repeat(4000), 5)).toBe(true)
  })

  it('QR: menú numerado con emoji, en lista, con la frase final', () => {
    const d = defaultAssistantMenusConfig()
    const text = numberedMenuText(
      {
        body: '¿Qué te gustaría hacer?',
        options: [
          { id: 'menu:schedule_visit', title: 'Agendar visita' },
          { id: 'menu:more_photos', title: 'Ver fotos' },
          { id: 'menu:talk_to_advisor', title: 'Hablar con un asesor' },
        ],
      },
      d.qr,
    )
    expect(text).toBe(
      '¿Qué te gustaría hacer?\n\n1️⃣ Agendar visita\n2️⃣ Ver fotos\n3️⃣ Hablar con un asesor\n\n_Responde con el número o escríbelo._',
    )
  })

  it('QR: en línea con números y separador propio, sin frase final', () => {
    const text = numberedMenuText(
      { body: 'Elige', options: opts(3) },
      { numbering: 'number', layout: 'inline', separator: ' | ', closing: '' },
    )
    expect(text).toBe('Elige\n\n1. Opción 1 | 2. Opción 2 | 3. Opción 3')
  })
})

describe('plantillas con marcadores obligatorios (D4)', () => {
  const schema = messageTemplateSchema({
    required: ['resumen'],
    allowed: ['resumen', 'nombre'],
    max: 500,
  })
  it('no se guarda si quitan el marcador obligatorio', () => {
    const r = schema.safeParse('Hola {{nombre}}, ¿confirmas?')
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.message).toMatch(/\{\{resumen\}\}/)
  })
  it('rechaza marcadores desconocidos y acepta los válidos', () => {
    expect(schema.safeParse('{{resumen}} {{precio}}').success).toBe(false)
    expect(schema.safeParse('{{resumen}}\nResponde SÍ o NO, {{ nombre }}').success).toBe(true)
    expect(templateMarkers('{{ a }} {{b}} {{a}}')).toEqual(['a', 'b'])
  })

  // Auditoría 2: lo que protege no se puede ESCONDER.
  const issues = (t: string) => schema.safeParse(t).error?.issues.map((i) => i.message) ?? []
  it('tachado o como código: no se guarda, con un mensaje claro', () => {
    expect(issues('Confirma con SÍ: ~{{resumen}}~')[0]).toMatch(/no puede ir tachado/)
    expect(issues('Confirma: `{{resumen}}`')[0]).toMatch(/como código/)
    expect(issues('Confirma:\n```\n{{resumen}}\n```')[0]).toMatch(/como código/)
    // Un tachado que NO contiene el marcador no molesta.
    expect(schema.safeParse('~antes~ {{resumen}}\nResponde SÍ o NO').success).toBe(true)
  })
  it('más de 3 saltos de línea seguidos o el marcador muy abajo: no se guarda', () => {
    expect(issues(`Hola${'\n'.repeat(4)}{{resumen}}`)[0]).toMatch(/saltos de línea/)
    expect(schema.safeParse(`Hola\n\n{{resumen}}\n\nResponde SÍ o NO`).success).toBe(true)
    const long = messageTemplateSchema({ required: ['resumen'], allowed: ['resumen'], max: 3000 })
    const r = long.safeParse(`${'Texto largo. '.repeat(40)}{{resumen}}`)
    expect(r.error?.issues[0]?.message).toMatch(/primeros 400 caracteres/)
  })
  it('frases que contradicen la confirmación: no se guarda (sin tildes ni mayúsculas)', () => {
    expect(issues('{{resumen}} No hace falta responder.')[0]).toMatch(/no hace falta responder/)
    expect(schema.safeParse('{{resumen}}\nYa está hecho ✅').success).toBe(false)
    // La plantilla de «guardado» puede apagar la lista.
    const saved = messageTemplateSchema({
      required: ['resumen'],
      allowed: ['resumen'],
      max: 500,
      forbidden: [],
    })
    expect(saved.safeParse('Listo, ya quedó guardado: {{resumen}}').success).toBe(true)
  })
})
