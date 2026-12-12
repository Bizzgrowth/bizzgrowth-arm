import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import type { GroupParticipant } from '../../../src/integrations/whatsapp'
import {
  ensureSelfLid,
  pickSelf,
  resetSelfLidAttempts,
} from '../../../src/modules/copilot/self-lid'
import { resolveChannel } from '../../../src/modules/whatsapp/channels'
import { addMember, type CopilotBench, copilotBench, GROUP_A, LAURA } from '../../support/copilot'
import { resetBench } from '../../support/copilot-matrix'
import { cleanupTestData } from '../../support/int-app'

/*
 * En el grupo la mención a @horizonte llegó por LID y, con
 * `self_lid` vacío, el copiloto la ignoró (`not_addressed`). Ahora la línea se identifica entre los
 * participantes del grupo (Evolution 2.3.8: solo `…@lid`, `username`, `name`, `imgUrl`): por
 * `username` igual al de su perfil o, sin él, por la MISMA foto (si hay un solo candidato).
 * Datos como los reales: 6 participantes con `@lid`, la línea con `name: null`.
 */

let b: CopilotBench
const LINE_LID = '187700000000101'
const PIC = 'https://pps.whatsapp.net/v/t61.24694-24/473402561_1066_n.jpg?ccb=11-4&oh=01_A&oe=6A'
const OTHER_PIC = 'https://pps.whatsapp.net/v/t61.24694-24/99999_2_n.jpg?ccb=11-4&oh=01_B&oe=6B'

const participants = (line: Partial<GroupParticipant> = {}): GroupParticipant[] => [
  { id: `${LINE_LID}@lid`, username: 'horizonteconstructora', name: null, imgUrl: PIC, ...line },
  { id: '187700000000201@lid', username: 'lauraq', name: 'Laura', imgUrl: OTHER_PIC },
  { id: '187700000000202@lid', username: null, name: 'Carlos', imgUrl: null },
  { id: '187700000000203@lid', username: 'laura.asesora', name: 'Laura', imgUrl: null },
  { id: '187700000000204@lid', username: null, name: null, imgUrl: null },
  { id: '187700000000205@lid', username: 'horizonte_ventas', name: 'Ventas', imgUrl: OTHER_PIC },
]

async function selfLid() {
  const [r] = await b.t.admin<{ self_lid: string | null }[]>`
    select self_lid from public.whatsapp_channels where id = ${b.A.channelId}`
  return r?.self_lid ?? null
}
async function errorCodes() {
  const rows = await b.t.admin<{ details: { code: string; reason?: string } }[]>`
    select details from public.monitor_process_logs
    where tenant_id = ${b.A.tenantId} and step = 'copilot_error' order by logged_at, id`
  return rows.map((r) => `${r.details.code}${r.details.reason ? `:${r.details.reason}` : ''}`)
}
const channel = () =>
  resolveChannel(b.t.deps, b.A.tenantId, { channelType: 'whatsapp', requireGroups: true })
/** Mención a la línea POR LID (como llega en los grupos). */
const mentionByLid = (text: string) =>
  b.msg(b.A, { text: `@${LINE_LID} ${text}`, mentions: [`${LINE_LID}@lid`] })

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
  resetSelfLidAttempts()
  await b.t.su`update public.whatsapp_channels set self_lid = null where id = ${b.A.channelId}`
  await b.t.admin`delete from public.monitor_process_logs where tenant_id = ${b.A.tenantId}`
  b.provider.state.profileUsername = 'horizonteconstructora'
  b.provider.state.pictureUrl = PIC
  b.provider.state.groupParticipants.set(GROUP_A, participants())
  b.provider.state.participantLookups = 0
})

describe('elegir a la línea entre los participantes', () => {
  it('por username exacto; sin username, por la foto (un solo candidato)', () => {
    expect(
      pickSelf({ username: 'horizonteconstructora', pictureUrl: null }, participants()),
    ).toEqual({
      lid: LINE_LID,
      by: 'username',
    })
    expect(pickSelf({ username: null, pictureUrl: PIC }, participants())).toEqual({
      lid: LINE_LID,
      by: 'picture',
    })
    // Dos con la misma foto: ambiguo (no se anota nada).
    expect(pickSelf({ username: null, pictureUrl: OTHER_PIC }, participants())).toEqual({
      lid: null,
      why: 'ambiguous',
    })
    expect(pickSelf({ username: 'otra', pictureUrl: null }, participants())).toEqual({
      lid: null,
      why: 'no_match',
    })
  })
})

describe('la mención por LID despierta al copiloto', () => {
  it('resuelve por username, anota (auditado) y responde; no vuelve a pedir participantes', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'Aquí estoy.' })
    await b.receive(mentionByLid('¿cuántos apartamentos tenemos?'))
    expect(await selfLid()).toBe(LINE_LID)
    expect(b.said(GROUP_A).at(-1)).toBe('Aquí estoy.')
    const [audit] = await b.t.admin<{ diff: Record<string, unknown> }[]>`
      select diff from public.audit_log where entity_id = ${b.A.channelId}
        and action = 'whatsapp_channel.self_lid_learned' order by created_at desc limit 1`
    expect(audit?.diff).toMatchObject({ source: 'participants_username' })
    await b.receive(mentionByLid('otra'))
    expect(b.provider.state.participantLookups).toBe(1)
  })

  it('sin username: por la foto si hay un solo candidato', async () => {
    b.provider.state.profileUsername = null
    b.provider.state.groupParticipants.set(GROUP_A, participants({ username: null }))
    expect(
      await ensureSelfLid(b.t.deps, await channel(), { tenantId: b.A.tenantId, group: GROUP_A }),
    ).toBe('resolved')
    expect(await selfLid()).toBe(LINE_LID)
  })

  it('ambigua: no anota y queda self_lid_unresolved (ambiguous)', async () => {
    b.provider.state.profileUsername = null
    b.provider.state.pictureUrl = OTHER_PIC
    b.provider.state.groupParticipants.set(GROUP_A, participants({ username: null, imgUrl: null }))
    const out = await ensureSelfLid(b.t.deps, await channel(), {
      tenantId: b.A.tenantId,
      group: GROUP_A,
    })
    expect(out).toBe('ambiguous')
    expect(await selfLid()).toBeNull()
    expect(await errorCodes()).toEqual(['self_lid_unresolved:ambiguous'])
  })

  it('sin coincidencia: error explícito, aviso en el panel y no se reintenta en cada mensaje', async () => {
    b.provider.state.groupParticipants.set(
      GROUP_A,
      participants({ username: 'otra-cosa', imgUrl: null }).map((p) => ({ ...p, imgUrl: null })),
    )
    b.copilot.reply = () => ({ intent: 'answer', text: 'no debería' })
    await b.receive(mentionByLid('hola'))
    await b.receive(mentionByLid('hola otra vez'))
    expect(b.copilot.runs).toHaveLength(0)
    expect(b.provider.state.participantLookups).toBe(1)
    expect(await errorCodes()).toEqual(['self_lid_unresolved:no_match'])
    const cfg = await b.A.client.get<{ lineIssues: { message: string }[] }>('/v1/tenant/copilot')
    expect(cfg.body.data.lineIssues[0]?.message).toBe(
      'No pude identificar la línea en el grupo «Equipo»: escribe cualquier mensaje desde el celular de la línea en ese grupo.',
    )
  })

  it('con un self_lid ya distinto: no lo pisa (ni la resolución ni el fromMe) y lo registra', async () => {
    await b.t
      .su`update public.whatsapp_channels set self_lid = '187700000009999' where id = ${b.A.channelId}`
    expect(
      await ensureSelfLid(b.t.deps, await channel(), { tenantId: b.A.tenantId, group: GROUP_A }),
    ).toBe('known')
    // La línea escribe en el grupo con OTRO LID: no se cambia; queda self_lid_conflict.
    await b.receive(b.msg(b.A, { phone: null, lid: LINE_LID, fromMe: true, text: 'hola' }))
    expect(await selfLid()).toBe('187700000009999')
    expect(await errorCodes()).toEqual(['self_lid_conflict'])
  })

  it('al marcar un grupo con el tema copiloto se encola la resolución (y la resuelve)', async () => {
    const res = await b.A.client.post<{ id: string }>('/v1/tenant/ai-alerts/targets', {
      kind: 'group',
      value: '120363000000000599@g.us',
      label: 'Otro grupo',
      topics: ['copilot'],
    })
    expect(res.status).toBe(201)
    const job = b.t.queue.pending.find((j) => j.name === JOB_NAMES.copilotSelfLid)
    expect(job?.data).toMatchObject({ tenantId: b.A.tenantId, group: '120363000000000599@g.us' })
    b.provider.state.groupParticipants.set('120363000000000599@g.us', participants())
    await b.t.queue.runAll((n) => n === JOB_NAMES.copilotSelfLid)
    expect(await selfLid()).toBe(LINE_LID)
  })
})
