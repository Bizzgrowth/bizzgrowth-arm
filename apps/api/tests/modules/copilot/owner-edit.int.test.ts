import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { ANA, addMember, type CopilotBench, copilotBench, LAURA } from '../../support/copilot'
import { actionMatrix, lastErrorCode, READER, resetBench, said } from '../../support/copilot-matrix'
import { cleanupTestData } from '../../support/int-app'

/*
 * PROPIETARIOS desde el copiloto (datos personales, Ley 1581): editar con `updateOwner` (la
 * validación del formulario del panel) y ver la ficha, ambos SOLO con «Consultar y hacer cambios».
 * SÍ, NO, SÍ de otra persona, «solo consultar», validación y otra inmobiliaria = no lo encuentra.
 */

let b: CopilotBench
let ownerA = ''
const PHONE_A = '+573101112233'
const oRef = (req: CopilotRunRequest) =>
  String(req.owners.find((o) => o.name === 'Carlos Dueño')?.ref)

async function owner() {
  const [o] = await b.t.admin<{ phone: string; email: string | null }[]>`
    select phone, email from public.owners where id = ${ownerA}`
  return o
}

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  await addMember(b.A.client, { name: 'Ana', phone: ANA, canEdit: true })
  await addMember(b.A.client, { name: 'Solo mira', phone: READER })
  const [o] = await b.t.admin<{ id: string }[]>`
    insert into public.owners (tenant_id, name, phone, availability_notes)
    values (${b.A.tenantId}, 'Carlos Dueño', ${PHONE_A}, 'Tardes') returning id`
  ownerA = o?.id ?? ''
  await b.t.admin`insert into public.owners (tenant_id, name, phone)
    values (${b.B.tenantId}, 'Olga Ajena', '+573109998877')`
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
})

describe('editar propietario (edit_owner)', () => {
  actionMatrix(() => b, {
    ask: 'el correo de Carlos es carlos@correo-ejemplo.co',
    reply: (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'edit_owner',
          params: { owner: oRef(req), changes: { email: 'carlos@correo-ejemplo.co' } },
        },
      ],
    }),
    summary: [
      'Datos del propietario *Carlos Dueño*',
      'Correo: (vacío) → *carlos@correo-ejemplo.co*',
    ],
    done: 'Datos de Carlos Dueño actualizados',
    reset: async () => {
      await b.t.admin`update public.owners set email = null where id = ${ownerA}`
    },
    untouched: async () => expect((await owner())?.email).toBeNull(),
    applied: async () => expect((await owner())?.email).toBe('carlos@correo-ejemplo.co'),
  })

  it('celular inválido: lo dice con la validación del panel', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'edit_owner', params: { owner: oRef(req), changes: { phone: '12' } } }],
    })
    await b.receive(b.mention(b.A, 'el celular de Carlos es 12'))
    expect(said(b)).toContain('Celular:')
    expect(await lastErrorCode(b)).toBe('validation')
    expect((await owner())?.phone).toBe(PHONE_A)
  })

  it('documento: no existe en la plataforma (not_supported)', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'edit_owner', params: { owner: oRef(req), changes: { document: '123' } } }],
    })
    await b.receive(b.mention(b.A, 'la cédula de Carlos es 123'))
    expect(said(b)).toContain('Eso no se puede cambiar por aquí (document)')
    expect(await lastErrorCode(b)).toBe('not_supported')
  })

  it('un propietario de otra inmobiliaria no se encuentra', async () => {
    b.copilot.reply = () => ({
      intent: 'actions',
      ops: [{ action: 'edit_owner', params: { owner_name: 'Olga', changes: { email: 'o@x.co' } } }],
    })
    await b.receive(b.mention(b.A, 'el correo de Olga es o@x.co'))
    expect(said(b)).toContain('No encontré a Olga')
    expect(await lastErrorCode(b)).toBe('not_found')
  })
})

describe('ficha del propietario (owner_details, sin SÍ, solo nivel de cambios)', () => {
  it('con nivel de cambios: la muestra; en la bitácora no quedan sus datos de contacto', async () => {
    b.copilot.reply = (req) => ({
      intent: 'query',
      ops: [{ action: 'owner_details', params: { owner: oRef(req) } }],
    })
    await b.receive(b.mention(b.A, '¿cuál es el celular de Carlos?'))
    expect(said(b)).toContain('👤 *Carlos Dueño*')
    // Auditoría 2 (H-1581): en el GRUPO solo lo mínimo enmascarado; la ficha, por chat directo.
    expect(said(b)).not.toContain(PHONE_A)
    expect(said(b)).toContain('Te mandé el detalle por chat directo')
    expect(b.said(LAURA).at(-1)).toContain(PHONE_A)
    const [log] = await b.t.admin<{ text: string }[]>`
      select text from public.copilot_messages where tenant_id = ${b.A.tenantId}
        and direction = 'out' order by created_at desc limit 1`
    expect(log?.text).not.toContain(PHONE_A)
  })

  it('«solo consultar»: ni se le ofrece ni se le muestra (permission)', async () => {
    b.copilot.reply = () => ({
      intent: 'query',
      ops: [{ action: 'owner_details', params: { owner_name: 'Carlos' } }],
    })
    await b.receive(b.mention(b.A, '¿cuál es el celular de Carlos?', { phone: READER }))
    expect(b.copilot.runs[0]?.capabilities.map((c) => c.name)).not.toContain('owner_details')
    expect(b.copilot.runs[0]?.owners).toEqual([])
    expect(said(b)).toContain('solo lo ve quien tiene el nivel «Consultar y hacer cambios»')
    expect(said(b)).not.toContain(PHONE_A)
    expect(await lastErrorCode(b)).toBe('permission')
  })

  it('de otra inmobiliaria: no lo encuentra', async () => {
    b.copilot.reply = () => ({
      intent: 'query',
      ops: [{ action: 'owner_details', params: { owner_name: 'Olga' } }],
    })
    await b.receive(b.mention(b.A, '¿quién es Olga?'))
    expect(said(b)).toContain('No encontré a Olga')
    expect(await lastErrorCode(b)).toBe('not_found')
  })
})
