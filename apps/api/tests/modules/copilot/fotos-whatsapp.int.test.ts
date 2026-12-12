import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { addMember, type CopilotBench, copilotBench, LAURA } from '../../support/copilot'
import { actionMatrix, lastErrorCode, READER, resetBench, said } from '../../support/copilot-matrix'
import { cleanupTestData } from '../../support/int-app'

/*
 * «FOTOS PARA WHATSAPP» por el copiloto: consultar cuáles fotos les envía el Empleado
 * IA a los clientes de un apartamento y elegirlas, sumar, quitar y ordenar por número con propuesta
 * + SÍ, el mismo permiso (`properties:write`) y el mismo servicio del panel (`updateProperty`).
 */

let b: CopilotBench
let p101 = ''
const IMGS = Array.from({ length: 12 }, (_, i) => `/media/prop/foto-${i + 1}.webp`)
const img = (...n: number[]) => n.map((x) => IMGS[x - 1] as string)

const pRef = (req: CopilotRunRequest, title: string) =>
  String(req.properties.find((p) => p.title === title)?.ref)

async function selection() {
  const [r] = await b.t.admin<{ assistant_media: string[] }[]>`
    select assistant_media from public.properties where id = ${p101}`
  return r?.assistant_media ?? []
}
const setSelection = (urls: string[]) =>
  b.t.admin`update public.properties set assistant_media = ${urls} where id = ${p101}`

const op = (params: Record<string, unknown>) => (req: CopilotRunRequest) => ({
  intent: 'actions' as const,
  ops: [
    {
      action: 'set_assistant_photos',
      params: { property: pRef(req, 'Apartamento 101 Torre Arrayanes'), ...params },
    },
  ],
})

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  await addMember(b.A.client, { name: 'Ana', phone: '+573001110002', canEdit: true })
  await addMember(b.A.client, { name: 'Solo mira', phone: READER })
  const [p] = await b.t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city,
      state, status, images)
    values (${b.A.tenantId}, 'Apartamento 101 Torre Arrayanes', 'apartment', 'sale', 300000000,
      'Chía', 'Cundinamarca', 'active', ${IMGS}) returning id`
  p101 = p?.id ?? ''
  await b.t.admin`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city,
      state, status, images)
    values (${b.B.tenantId}, 'Apartamento 909 de la otra', 'apartment', 'sale', 300000000,
      'Chía', 'Cundinamarca', 'active', ${IMGS})`
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
})

describe('elegir las fotos que envía el Empleado IA (set_assistant_photos)', () => {
  actionMatrix(() => b, {
    ask: 'que a los clientes del 101 les mande solo la 1, 3 y 7',
    reply: op({ mode: 'set', photos: [1, 3, 7] }),
    summary: ['Fotos para WhatsApp', 'Fotos: (ninguna) → *1, 3, 7*'],
    done: 'Fotos para WhatsApp',
    reset: async () => {
      await setSelection([])
    },
    untouched: async () => expect(await selection()).toEqual([]),
    applied: async () => expect(await selection()).toEqual(img(1, 3, 7)),
  })
})

describe('consultar, sumar, quitar y ordenar', () => {
  it('«¿qué fotos le manda la IA…?»: sin selección = solo la portada; con selección, su orden', async () => {
    await setSelection([])
    b.copilot.reply = (req) => ({
      intent: 'query',
      ops: [
        {
          action: 'assistant_photos',
          params: { property: pRef(req, 'Apartamento 101 Torre Arrayanes') },
        },
      ],
    })
    await b.receive(b.mention(b.A, '¿qué fotos le manda la IA a los clientes del 101?'))
    expect(said(b)).toContain('solo envía la portada')
    await setSelection(img(7, 1))
    await b.receive(b.mention(b.A, '¿y ahora?'))
    expect(said(b)).toContain('*7, 1*')
    expect(said(b)).toContain('de 12')
  })

  it('quitar una y ordenar (primero la 7) con el mismo servicio', async () => {
    await setSelection(img(1, 3, 7))
    b.copilot.reply = op({ mode: 'remove', photos: [3] })
    await b.receive(b.mention(b.A, 'que ya no mande la 3 del 101'))
    expect(said(b)).toContain('1, 3, 7 → *1, 7*')
    await b.yes(b.A)
    expect(await selection()).toEqual(img(1, 7))
    b.copilot.reply = op({ mode: 'set', photos: [7, 1] })
    await b.receive(b.mention(b.A, 'del 101 que mande primero la 7'))
    await b.yes(b.A)
    expect(await selection()).toEqual(img(7, 1))
    b.copilot.reply = op({ mode: 'add', photos: [2] })
    await b.receive(b.mention(b.A, 'súmale la 2 al 101'))
    await b.yes(b.A)
    expect(await selection()).toEqual(img(7, 1, 2))
  })

  it('dos operaciones en una propuesta («quita la 2 y agrega la 5»): la segunda va sobre la primera', async () => {
    await setSelection(img(1, 2, 3))
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        ...op({ mode: 'remove', photos: [2] })(req).ops,
        ...op({ mode: 'add', photos: [5] })(req).ops,
      ],
    })
    await b.receive(b.mention(b.A, 'del 101 quita la 2 y agrega la 5'))
    await b.yes(b.A)
    expect(await selection()).toEqual(img(1, 3, 5))
  })

  it('número que no existe → dice cuántas tiene; nada se propone', async () => {
    await setSelection([])
    b.copilot.reply = op({ mode: 'set', photos: [1, 40] })
    await b.receive(b.mention(b.A, 'del 101 manda la 1 y la 40'))
    expect(said(b)).toContain('tiene 12 fotos')
    expect(await lastErrorCode(b)).toBe('validation')
    expect(await selection()).toEqual([])
  })

  it('el tope de la inmobiliaria (10 por defecto) se respeta antes del SÍ', async () => {
    await setSelection([])
    b.copilot.reply = op({ mode: 'set', photos: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] })
    await b.receive(b.mention(b.A, 'del 101 que mande las 11 primeras'))
    expect(said(b)).toContain('hasta 10')
    expect(await selection()).toEqual([])
  })

  it('ya está así → lo dice y no propone', async () => {
    await setSelection(img(1, 3))
    b.copilot.reply = op({ mode: 'set', photos: [1, 3] })
    await b.receive(b.mention(b.A, 'del 101 que mande la 1 y la 3'))
    expect(said(b)).toContain('Ya está así')
  })

  it('si alguien cambia la selección en el panel antes del SÍ, no se toca nada', async () => {
    await setSelection([])
    b.copilot.reply = op({ mode: 'set', photos: [2] })
    await b.receive(b.mention(b.A, 'del 101 solo la 2'))
    await setSelection(img(5))
    await b.yes(b.A)
    expect(said(b)).toContain('cambió desde que te mostré el resumen')
    expect(await selection()).toEqual(img(5))
  })

  it('otra inmobiliaria: su apartamento no llega a la IA (no se puede nombrar)', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    await b.receive(b.mention(b.A, '¿qué fotos manda el 909?'))
    const req = b.copilot.runs.at(-1)
    expect(req?.properties.some((p) => String(p.title).includes('909'))).toBe(false)
    expect(req?.capabilities.map((c) => c.name)).toEqual(
      expect.arrayContaining(['assistant_photos', 'set_assistant_photos']),
    )
  })

  it('«solo consultar» puede consultar pero no recibe la acción de cambio', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    await b.receive(b.mention(b.A, '¿qué fotos manda el 101?', { phone: READER }))
    const names = b.copilot.runs.at(-1)?.capabilities.map((c) => c.name) ?? []
    expect(names).toContain('assistant_photos')
    expect(names).not.toContain('set_assistant_photos')
  })
})
