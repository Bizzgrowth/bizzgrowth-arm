import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import { addMember, type CopilotBench, copilotBench } from '../../support/copilot'
import { resetBench } from '../../support/copilot-matrix'
import { cleanupTestData } from '../../support/int-app'

/*
 * EQUIPO (copiloto) vs LEADS, regla del dueño: «una cosa es ser un lead y otra
 * ser un miembro asistido por el copiloto; si te desactivan, pasas a volverte un lead».
 *  1. Miembro ACTIVO: su chat directo es del copiloto; nunca crea lead ni cuenta como cliente.
 *  2. Desactivado / excluido / quitado: su siguiente mensaje directo sigue el camino de clientes
 *     (Empleado IA, lead, cifras). Reactivado: vuelve al copiloto. En GRUPOS nada cambia.
 *  3. Interruptor general apagado: el miembro activo sigue siendo equipo (se ignora, con su traza).
 *  4. `team_contact_keys()` solo incluye al equipo ACTIVO.
 *  5. Migración de datos 0501: leads que son miembros activos pasan a contacto, sin perder nada.
 */

let b: CopilotBench
const P_ACTIVE = '+573002420001'
const P_OFF = '+573002420002'
const P_CLIENT = '+573002420003'
const P_OTHER = '+573002420004'
const LID_ACTIVE = '242000000000001'

const tenantId = () => b.A.tenantId

async function leads(phone: string, tenant = tenantId()) {
  return b.t.admin<{ id: string; lead_since: Date | null }[]>`
    select id, lead_since from public.leads where tenant_id = ${tenant} and phone = ${phone}`
}
async function setStatus(phone: string, status: 'authorized' | 'excluded') {
  await b.t.admin`update public.copilot_members set status = ${status}
    where tenant_id = ${tenantId()} and phone = ${phone}`
}
async function keys(tenant = tenantId()) {
  return b.t.su.begin(async (sql) => {
    await sql`select set_config('app.tenant_id', ${tenant}, true)`
    const [r] = await sql<{ k: string[] }[]>`select public.team_contact_keys() as k`
    return r?.k ?? []
  })
}
/** Pasa el buffer del cliente y ejecuta la respuesta del Empleado IA. */
async function flushReplies() {
  b.clock.set(new Date(Date.now() + 60_000))
  await b.t.queue.runAll((n) => n === JOB_NAMES.reply)
}
const direct = (phone: string, text = 'hola, busco un apartamento') =>
  b.msg(b.A, { isGroup: false, phone, text })

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Activa', phone: P_ACTIVE, canEdit: true })
  await addMember(b.A.client, { name: 'Con LID', phone: P_OTHER, canEdit: true })
  await addMember(b.A.client, { name: 'Desactivada', phone: P_OFF, status: 'excluded' })
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
  b.clock.set(new Date())
  await b.t.su`delete from public.leads where tenant_id in (${b.A.tenantId}, ${b.B.tenantId})`
  await b.t.admin`delete from public.monitor_process_logs where tenant_id = ${tenantId()}`
  await b.t.admin`update public.tenants set copilot_enabled = true where id = ${tenantId()}`
  await setStatus(P_ACTIVE, 'authorized')
})

describe('chat directo: activo = copiloto; desactivado = cliente', () => {
  it('miembro activo: lo atiende el copiloto, sin lead ni Empleado IA', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'Hola equipo' })
    await b.receive(direct(P_ACTIVE))
    expect(b.copilot.runs).toHaveLength(1)
    expect(b.said(P_ACTIVE)).toEqual(['Hola equipo'])
    expect(await leads(P_ACTIVE)).toHaveLength(0)
    expect(b.ai.runs).toHaveLength(0)
  })

  it('desactivarlo: su siguiente mensaje crea su lead y lo atiende el Empleado IA; reactivarlo lo devuelve al copiloto', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'Hola equipo' })
    await setStatus(P_ACTIVE, 'excluded')
    await b.receive(direct(P_ACTIVE))
    await flushReplies()
    expect(b.copilot.runs).toHaveLength(0)
    const created = await leads(P_ACTIVE)
    expect(created).toHaveLength(1)
    expect(created[0]?.lead_since).not.toBeNull()
    expect(b.ai.runs.length).toBeGreaterThan(0)
    expect(b.said(P_ACTIVE).length).toBeGreaterThan(0)
    expect(b.said(P_ACTIVE)).not.toContain('Hola equipo')
    // Sigue su conversación como cliente: segundo mensaje, mismo lead.
    await b.receive(direct(P_ACTIVE, 'y de tres habitaciones'))
    await flushReplies()
    expect(await leads(P_ACTIVE)).toHaveLength(1)
    // Reactivado: vuelve al copiloto (el lead que ya tenía no se borra).
    await setStatus(P_ACTIVE, 'authorized')
    b.provider.clear()
    await b.receive(direct(P_ACTIVE, 'de nuevo, equipo'))
    expect(b.copilot.runs).toHaveLength(1)
    expect(b.said(P_ACTIVE)).toEqual(['Hola equipo'])
    expect(await leads(P_ACTIVE)).toHaveLength(1)
  })

  it('desactivado de verdad (usuario vinculado inactivo): también es cliente', async () => {
    const [u] = await b.t.admin<{ id: string }[]>`
      select id from public.users where tenant_id = ${tenantId()} limit 1`
    await addMember(b.A.client, {
      name: 'Con usuario',
      phone: '+573002420009',
      userId: u?.id ?? '',
    })
    await b.t.admin`update public.users set is_active = false where id = ${u?.id ?? ''}`
    try {
      await b.receive(direct('+573002420009'))
      expect(b.copilot.runs).toHaveLength(0)
      expect(await leads('+573002420009')).toHaveLength(1)
    } finally {
      await b.t.admin`update public.users set is_active = true where id = ${u?.id ?? ''}`
    }
  })

  it('quitado de la lista: es un cliente más', async () => {
    await addMember(b.A.client, { name: 'Quitado', phone: '+573002420008' })
    await b.t.admin`delete from public.copilot_members
      where tenant_id = ${tenantId()} and phone = '+573002420008'`
    await b.receive(direct('+573002420008'))
    expect(b.copilot.runs).toHaveLength(0)
    expect(await leads('+573002420008')).toHaveLength(1)
  })

  it('por LID: un miembro activo identificado solo por LID no crea lead; desactivado sí', async () => {
    await addMember(b.A.client, { name: 'Solo LID', lid: LID_ACTIVE })
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    await b.receive(b.msg(b.A, { isGroup: false, phone: null, lid: LID_ACTIVE }))
    expect(b.copilot.runs).toHaveLength(1)
    const count = async () =>
      (
        await b.t.admin<{ n: number }[]>`
        select count(*)::int as n from public.leads
        where tenant_id = ${tenantId()} and whatsapp_lid = ${LID_ACTIVE}`
      )[0]?.n
    expect(await count()).toBe(0)
    await b.t.admin`update public.copilot_members set status = 'excluded'
      where tenant_id = ${tenantId()} and lid = ${LID_ACTIVE}`
    await b.receive(b.msg(b.A, { isGroup: false, phone: null, lid: LID_ACTIVE }))
    expect(b.copilot.runs).toHaveLength(1)
    expect(await count()).toBe(1)
  })

  it('en un GRUPO nada cambia: la persona desactivada se ignora y no crea lead', async () => {
    await b.receive(b.mention(b.A, 'hola', { phone: P_OFF }))
    expect(b.copilot.runs).toHaveLength(0)
    expect(await leads(P_OFF)).toHaveLength(0)
    const rows = await b.t.admin<{ details: { reason: string } }[]>`
      select details from public.monitor_process_logs
      where tenant_id = ${tenantId()} and step = 'copilot_ignored'`
    expect(rows.map((r) => r.details.reason)).toEqual(['excluded'])
  })
})

describe('interruptor general apagado', () => {
  it('el miembro activo sigue siendo equipo: se ignora, sin lead, con su traza visible', async () => {
    await b.t.admin`update public.tenants set copilot_enabled = false where id = ${tenantId()}`
    await b.receive(direct(P_ACTIVE))
    expect(b.copilot.runs).toHaveLength(0)
    expect(b.ai.runs).toHaveLength(0)
    expect(b.said(P_ACTIVE)).toEqual([])
    expect(await leads(P_ACTIVE)).toHaveLength(0)
    const steps = await b.t.admin<{ details: { reason: string } }[]>`
      select details from public.monitor_process_logs
      where tenant_id = ${tenantId()} and step = 'copilot_ignored'`
    expect(steps.map((s) => s.details.reason)).toEqual(['copilot_off'])
    const traces = await b.t.admin<{ kind: string; trace: { steps: { step: string }[] } }[]>`
      select kind, trace from public.copilot_turn_traces
      where tenant_id = ${tenantId()} and chat like 'directo:%' order by created_at desc limit 1`
    expect(traces[0]?.kind).toBe('filtered')
    expect(traces[0]?.trace.steps.map((s) => s.step)).toEqual(['copilot_ignored'])
  })
})

describe('team_contact_keys(): solo el equipo ACTIVO', () => {
  it('incluye al activo y la línea; excluye al desactivado', async () => {
    const k = await keys()
    expect(k).toContain(P_ACTIVE)
    expect(k).toContain(P_OTHER)
    expect(k).not.toContain(P_OFF)
    await setStatus(P_ACTIVE, 'excluded')
    expect(await keys()).not.toContain(P_ACTIVE)
    await setStatus(P_ACTIVE, 'authorized')
    expect(await keys()).toContain(P_ACTIVE)
  })

  it('no incluye a quien está vinculado a un usuario inactivo ni a otra inmobiliaria', async () => {
    expect(await keys(b.B.tenantId)).not.toContain(P_ACTIVE)
    expect(await keys(b.B.tenantId)).not.toContain(P_OFF)
  })
})

describe('migración de datos 0501: miembros activos con lead pasan a contacto', () => {
  const sqlOf = readFileSync(
    new URL('../../../src/db/migrations/0502_equipo_activo_datos.sql', import.meta.url),
    'utf8',
  )
  const run = async () => {
    for (const stmt of sqlOf.split('--> statement-breakpoint')) {
      if (stmt.trim()) await b.t.su.unsafe(stmt)
    }
  }
  const mk = async (tenant: string, phone: string, name: string) => {
    const [l] = await b.t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, name) values (${tenant}, ${phone}, ${name})
      returning id`
    const id = l?.id ?? ''
    const [c] = await b.t.admin<{ id: string }[]>`
      insert into public.conversations (tenant_id, lead_id, status) values (${tenant}, ${id}, 'active')
      returning id`
    await b.t.admin`insert into public.messages (tenant_id, conversation_id, role, content)
      values (${tenant}, ${c?.id ?? ''}, 'user', 'hola')`
    await b.t.admin`insert into public.appointments (tenant_id, lead_id, scheduled_at)
      values (${tenant}, ${id}, now() + interval '2 days')`
    return id
  }
  const state = async (id: string) => {
    const [r] = await b.t.admin<{ ls: Date | null; msgs: number; appts: number; convs: number }[]>`
      select l.lead_since as ls,
        (select count(*)::int from public.messages m join public.conversations c on c.id = m.conversation_id where c.lead_id = l.id) as msgs,
        (select count(*)::int from public.appointments a where a.lead_id = l.id) as appts,
        (select count(*)::int from public.conversations c where c.lead_id = l.id) as convs
      from public.leads l where l.id = ${id}`
    return r
  }

  it('activo → contacto (conserva chat y citas); desactivado → sigue lead; otro negocio intacto; idempotente', async () => {
    const active = await mk(tenantId(), P_ACTIVE, 'Miembro activo')
    const off = await mk(tenantId(), P_OFF, 'Miembro desactivado')
    const client = await mk(tenantId(), P_CLIENT, 'Cliente real')
    // Mismo celular que un miembro activo de A, pero en la inmobiliaria B (sin esa persona).
    const other = await mk(b.B.tenantId, P_ACTIVE, 'Otro negocio')
    const hash = async () =>
      (
        await b.t.admin<{ n: number }[]>`
        select count(*)::int as n from public.leads where lead_since is null
        and tenant_id in (${tenantId()}, ${b.B.tenantId})`
      )[0]?.n

    await run()
    expect(await state(active)).toMatchObject({ ls: null, msgs: 1, appts: 1, convs: 1 })
    expect((await state(off))?.ls).not.toBeNull()
    expect((await state(client))?.ls).not.toBeNull()
    expect((await state(other))?.ls).not.toBeNull()
    expect(await hash()).toBe(1)
    await run()
    expect(await hash()).toBe(1)
    // El tablero de Leads ya no lo lista (es contacto) y sigue en la Bandeja (su chat existe).
    expect((await state(active))?.convs).toBe(1)
    // FORCE restaurado.
    const [f] = await b.t.admin<{ f: boolean }[]>`
      select relforcerowsecurity as f from pg_class where oid = 'public.leads'::regclass`
    expect(f?.f).toBe(true)
  })
})
