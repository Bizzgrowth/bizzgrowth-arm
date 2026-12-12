import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { addMember, type CopilotBench, copilotBench, GROUP_A, LAURA } from '../../support/copilot'
import { resetBench } from '../../support/copilot-matrix'
import { cleanupTestData } from '../../support/int-app'

/*
 * lo que falló en la PRIMERA PRUEBA REAL del dueño en producción, chat
 * directo 1:1 con la línea:
 *   1. el resumen pedía «citar» también en el chat directo (y el SÍ suelto tardío no explicaba);
 *   2. «No entendí bien» sin motivo en el monitor;
 *   3. «dame la url de esa publicación» no daba la ficha pública;
 *   8. un voto de encuesta (`pollUpdateMessage`, `unknown` sin texto) llegó 5 veces a la IA.
 */

let b: CopilotBench
let active = ''
let inactive = ''
const DIRECT = '+573001110071'
const direct = (text: string, o: Record<string, unknown> = {}) =>
  b.msg(b.A, { phone: DIRECT, text, isGroup: false, ...o })
const lastDirect = () => b.said(DIRECT).at(-1) ?? ''
const ref = (req: CopilotRunRequest, title: string) =>
  String(req.properties.find((p) => p.title === title)?.ref)
const edit101 = (req: CopilotRunRequest) => ({
  intent: 'actions' as const,
  ops: [
    {
      action: 'edit_property',
      params: { property: ref(req, 'Apto 101'), changes: { bedrooms: 3 } },
    },
  ],
})
const fichaUrl = (id: string) =>
  `${b.t.deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')}/p/${b.A.tenantSlug}/propiedades/${id}`

async function errors() {
  return b.t.admin<{ details: Record<string, unknown> }[]>`
    select details from public.monitor_process_logs
    where tenant_id = ${b.A.tenantId} and step = 'copilot_error' order by logged_at, id`
}

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Dueño', phone: DIRECT, canEdit: true })
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  // Catálogo público visible (contacto público obligatorio, migración 0165).
  await b.t.su`update public.tenants
    set public_settings = public_settings || '{"whatsapp_contact": "+573001234567"}'::jsonb
    where id = ${b.A.tenantId}`
  const rows = await b.t.admin<{ id: string; title: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, status, description)
    values
      (${b.A.tenantId}, 'Apto 101', 'apartment', 'sale', 300000000, 'Chía', 'Cundinamarca', 'active', 'Parqueadero *RV-20 · Depósito D-3'),
      (${b.A.tenantId}, 'Apto 202', 'apartment', 'sale', 280000000, 'Chía', 'Cundinamarca', 'inactive', null)
    returning id, title`
  active = rows.find((r) => r.title === 'Apto 101')?.id ?? ''
  inactive = rows.find((r) => r.title === 'Apto 202')?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
  await b.t.admin`delete from public.monitor_process_logs where tenant_id = ${b.A.tenantId}`
  await b.t.admin`update public.properties set bedrooms = 0 where tenant_id = ${b.A.tenantId}`
  b.clock.set(new Date(Date.now() + 120_000))
})

// (B12): los pedidos nombran el apartamento; sin nombrarlo el servidor pregunta cuál
// (property-guard.ts, probado en paridad-int.test.ts).
describe('1. chat directo: confirmar sin citar', () => {
  it('el resumen no pide citar; el SÍ suelto aplica', async () => {
    b.copilot.reply = edit101
    await b.receive(direct('únicamente en el 101 cámbiala a 3 habitaciones'))
    expect(lastDirect()).toContain('Responde *SÍ* para hacerlo o *NO* para cancelar')
    expect(lastDirect()).not.toContain('citando')
    await b.receive(direct('si'))
    expect(lastDirect()).toContain('✅ Guardado: *Apto 101*')
  })

  it('SÍ suelto después de otra respuesta: explica qué pasó (no un genérico)', async () => {
    b.copilot.reply = edit101
    await b.receive(direct('al 101 cámbiala a 3 habitaciones'))
    b.copilot.reply = () => ({ intent: 'answer', text: 'Hay 2 apartamentos.' })
    await b.receive(direct('¿cuántos apartamentos tenemos?'))
    await b.receive(direct('sí'))
    expect(lastDirect()).toMatch(/^Tu SÍ llegó después de otra respuesta mía/)
    expect(lastDirect()).toContain('No hice nada todavía.')
  })

  it('en el grupo el resumen sí pide citarlo', async () => {
    b.copilot.reply = edit101
    await b.receive(b.mention(b.A, 'al 101 cámbiala a 3 habitaciones'))
    expect(b.said(GROUP_A).at(-1)).toContain('Responde *SÍ* citando este mensaje')
  })
})

describe('2. respuesta inválida de la IA: motivo en el monitor y mensaje útil', () => {
  it('queda el MOTIVO (sin el texto del pedido) y si hubo reintento', async () => {
    b.copilot.reply = () => ({
      intent: null,
      fallback: true,
      error: 'invalid',
      invalid_reason: 'unknown_ref',
      retries: 1,
    })
    await b.receive(direct('unicamente en ese cambiala a 3 habitaciones y luego dame el enlace'))
    expect(lastDirect()).toContain('No identifiqué a cuál apartamento')
    const [e] = await errors()
    expect(e?.details).toMatchObject({
      code: 'ai_invalid',
      stage: 'ai',
      reason: 'unknown_ref',
      retried: true,
    })
    expect(JSON.stringify(e)).not.toContain('habitaciones')
  })

  it('pedido mixto: se propone lo que sí y se avisa lo que no', async () => {
    b.copilot.reply = (req) => ({ ...edit101(req), skipped_ops: 1 })
    await b.receive(direct('al 101 cámbiala a 3 habitaciones y mándale un fax al dueño'))
    expect(lastDirect()).toContain('Habitaciones')
    expect(lastDirect()).toContain('Una parte de tu pedido no la puedo hacer por aquí')
  })
})

describe('3. enlace público de la publicación', () => {
  it('cada apartamento ACTIVO viaja a la IA con su URL; el inactivo, sin URL', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    await b.receive(direct('dame la url de esa publicación'))
    const props = b.copilot.runs.at(-1)?.properties ?? []
    expect(props.find((p) => p.title === 'Apto 101')?.url).toBe(fichaUrl(active))
    expect(props.find((p) => p.title === 'Apto 202')?.url).toBeUndefined()
  })

  it('la ficha lleva «Ver publicación» (activa) o «No está publicada» (inactiva)', async () => {
    b.copilot.reply = (req) => ({ intent: 'show_property', property: ref(req, 'Apto 101') })
    await b.receive(direct('¿qué tiene el 101?'))
    expect(lastDirect()).toContain(`🔗 Ver publicación: ${fichaUrl(active)}`)
    b.copilot.reply = (req) => ({ intent: 'show_property', property: ref(req, 'Apto 202') })
    await b.receive(direct('¿qué tiene el 202?'))
    expect(lastDirect()).toContain('No está publicada (estado inactiva)')
    expect(lastDirect()).not.toContain(inactive)
  })

  it('«✅ Guardado» trae el enlace para validar', async () => {
    b.copilot.reply = edit101
    await b.receive(direct('al 101 cámbiala a 3 habitaciones y dame el enlace para validar'))
    await b.receive(direct('sí'))
    expect(lastDirect()).toContain('✅ Guardado: *Apto 101*')
    expect(lastDirect()).toContain(`🔗 Ver publicación: ${fichaUrl(active)}`)
  })

  it('una URL inventada por la IA no sale', async () => {
    b.copilot.reply = () => ({
      intent: 'answer',
      text: 'Aquí: https://arm.example.com/propiedades',
    })
    await b.receive(direct('dame la url'))
    expect(lastDirect()).toBe('Aquí: (enlace no disponible)')
  })
})

describe('4. formato de la ficha', () => {
  it('el asterisco de la descripción no rompe el negrito', async () => {
    b.copilot.reply = (req) => ({ intent: 'show_property', property: ref(req, 'Apto 101') })
    await b.receive(direct('¿qué tiene el 101?'))
    expect(lastDirect()).toContain('Parqueadero ∗RV-20 · Depósito D-3')
    expect(lastDirect().replace('*Apto 101*', '')).not.toContain('*')
  })
})

describe('8. mensajes sin texto no llegan a la IA', () => {
  it('voto de encuesta (`unknown` sin texto): sin IA, sin respuesta, `copilot_ignored` no_text', async () => {
    for (let i = 0; i < 5; i++) await b.receive(direct('', { type: 'unknown' }))
    expect(b.copilot.runs).toHaveLength(0)
    expect(b.said(DIRECT)).toEqual([])
    const steps = await b.t.admin<{ details: { reason: string } }[]>`
      select details from public.monitor_process_logs
      where tenant_id = ${b.A.tenantId} and step = 'copilot_ignored'`
    expect(steps.map((s) => s.details.reason)).toEqual(Array(5).fill('no_text'))
    const [saved] = await b.t.admin<{ n: number }[]>`
      select count(*)::int as n from public.copilot_messages where tenant_id = ${b.A.tenantId}`
    expect(saved?.n).toBe(0)
  })

  it('mensaje vacío (texto en blanco) en el grupo con mención de cita: sin IA', async () => {
    await b.receive(b.msg(b.A, { text: '   ' }))
    await b.receive(direct('  '))
    expect(b.copilot.runs).toHaveLength(0)
    expect(b.said(DIRECT)).toEqual([])
    expect(b.said(GROUP_A)).toEqual([])
  })
})
