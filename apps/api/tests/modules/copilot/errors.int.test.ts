import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { ProviderError } from '../../../src/integrations/whatsapp'
import { addMember, type CopilotBench, copilotBench, GROUP_A, LAURA } from '../../support/copilot'
import { cleanupTestData } from '../../support/int-app'

/*
 * ERRORES sin nada «volando»: cada falla queda en el monitor con su código y la persona
 * recibe un mensaje claro (IA con respuesta inválida, WhatsApp que no envía, foto que no se
 * descarga con el resto aplicado, validación al confirmar). Ver modules/copilot/errors.ts.
 */

let b: CopilotBench
let propId = ''
const pRef = (req: CopilotRunRequest) =>
  String(req.properties.find((p) => p.title === 'Apto 7')?.ref)
const lastSaid = () => b.said(GROUP_A).at(-1) ?? ''
async function codes() {
  const rows = await b.t.admin<{ details: { code: string } }[]>`
    select details from public.monitor_process_logs
    where tenant_id = ${b.A.tenantId} and step = 'copilot_error' order by logged_at, id`
  return rows.map((r) => r.details.code)
}

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  const [p] = await b.t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
    values (${b.A.tenantId}, 'Apto 7', 'apartment', 'sale', 200000000, 'Chía', 'Cundinamarca')
    returning id`
  propId = p?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  b.provider.clear()
  b.provider.state.permanentFail = false
  b.copilot.runs.splice(0)
  b.t.queue.clear()
  b.clock.set(new Date(Date.now() + 120_000))
  await b.t.su`delete from public.copilot_actions where tenant_id = ${b.A.tenantId}`
  await b.t.su`delete from public.copilot_messages where tenant_id = ${b.A.tenantId}`
  await b.t.admin`delete from public.monitor_process_logs where tenant_id = ${b.A.tenantId}`
})

describe('errores del copiloto', () => {
  it('la IA responde algo inválido: «no entendí» + código ai_invalid', async () => {
    b.copilot.reply = () => ({ intent: null, fallback: true, error: 'invalid' })
    await b.receive(b.mention(b.A, 'blablá'))
    expect(lastSaid()).toContain('No entendí bien el pedido')
    expect(await codes()).toEqual(['ai_invalid'])
  })

  it('validación del panel: mensaje claro con el motivo y código validation', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'edit_property', params: { property: pRef(req), changes: { price: -5 } } }],
    })
    await b.receive(b.mention(b.A, 'ponle precio -5 al 7'))
    expect(lastSaid()).toMatch(/No puedo guardar eso:\nPrecio: /)
    expect(await codes()).toEqual(['validation'])
  })

  it('cliente inexistente en el contexto: código not_found y pregunta cuál', async () => {
    b.copilot.reply = () => ({
      intent: 'actions',
      ops: [{ action: 'pause_bot', params: { lead: 'L99' } }],
    })
    await b.receive(b.mention(b.A, 'apágate con Nadie'))
    // los interruptores del chat buscan también por nombre: sin referencia ni nombre, pregunta.
    expect(lastSaid()).toBe('¿A cuál cliente? No lo encontré.')
    expect(await codes()).toEqual(['not_found'])
  })

  it('WhatsApp no envía la respuesta: queda send_failed en el monitor', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'Hola' })
    b.provider.state.permanentFail = true
    await b.receive(b.mention(b.A, 'hola'))
    expect(await codes()).toEqual(['send_failed'])
  })

  it('una foto no se descarga: se aplica el resto y se dice exactamente qué faltó', async () => {
    const download = b.provider.provider.downloadMedia
    b.provider.provider.downloadMedia = async (ref) => {
      if (ref.id === 'IMG-MALA') throw new ProviderError('upstream', 'caído', 503)
      return download(ref)
    }
    try {
      for (const id of ['IMG-BUENA', 'IMG-MALA']) {
        await b.receive(
          b.msg(b.A, { type: 'image', text: '', mediaRef: { id, mimeType: 'image/jpeg' } }),
        )
      }
      b.copilot.reply = (req) => ({
        intent: 'actions',
        ops: [
          { action: 'edit_property', params: { property: pRef(req), changes: { bedrooms: 2 } } },
          { action: 'add_photos', params: { property: pRef(req) } },
        ],
      })
      await b.receive(b.mention(b.A, 'el 7 tiene 2 habitaciones y agrega estas fotos'))
      await b.yes(b.A)
      expect(lastSaid()).toContain('✅ Guardado')
      expect(lastSaid()).toContain('Fotos agregadas: 1 de 2')
      expect(lastSaid()).toContain('La foto 2 no se pudo descargar de WhatsApp')
      const [p] = await b.t.admin<{ bedrooms: number; images: string[] }[]>`
        select bedrooms, images from public.properties where id = ${propId}`
      expect(p?.bedrooms).toBe(2)
      expect(p?.images).toHaveLength(1)
      expect(await codes()).toEqual(['photo_download_failed'])
    } finally {
      b.provider.provider.downloadMedia = download
    }
  })

  it('el estado cambió antes del SÍ: conflicto explicado, nada a medias', async () => {
    await b.t.admin`update public.properties set status = 'active' where id = ${propId}`
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'edit_property',
          params: { property: pRef(req), changes: { status: 'reserved' } },
        },
      ],
    })
    await b.receive(b.mention(b.A, 'marca el 7 como reservado'))
    // Antes del SÍ alguien lo pasó a vendido en el panel: reservar ya no aplica.
    await b.t.admin`update public.properties set status = 'sold' where id = ${propId}`
    await b.yes(b.A)
    expect(lastSaid()).toContain('No se guardaron los datos: Solo una propiedad activa')
    expect(await codes()).toEqual(['conflict'])
  })
})
