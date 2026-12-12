import { CONSENT_TEXTS } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import type { InboundMessage } from '../../../src/integrations/whatsapp'
import { consentTextSha256 } from '../../../src/modules/consents/record'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * aviso de privacidad del asistente. La primera vez que responde a un cliente envía, ANTES
 * de la respuesta, quién trata sus datos (la inmobiliaria), para qué (con IA), sus derechos y el
 * enlace al aviso; guarda la evidencia (`messaging_notice`, canal y versión). No se repite, no
 * se envía si el cliente ya autorizó en el portal y, si el envío falla, se reintenta luego.
 */

const CLIENT = '+573007770011'
const provider = fakeProvider('evolution')
const ai = fakeAi((req) => ({ reply_text: `Respuesta a: ${req.inbound.text}` }))
const clock = testClock()
const SITE = 'http://localhost:5180' // PUBLIC_APP_URL de src/test-env.ts

let t: TestApp
let A: { tenantId: string; channelId: string; name: string }
let seq = 0

function msg(text: string, from = CLIENT): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'evolution',
    from,
    replyTo: from.slice(1),
    messageId: `AVISO-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente Aviso',
    timestamp: new Date(),
  }
}

async function converse(text: string, from = CLIENT) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(msg(text, from)) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  clock.set(new Date(Date.now() + 60_000))
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

const consentsOf = (phone: string) =>
  t.admin<Record<string, unknown>[]>`
    select c.purpose, c.channel, c.consent_version, c.text_sha256, c.document, c.ip
      from public.consent_records c join public.leads l on l.id = c.subject_id
     where l.tenant_id = ${A.tenantId} and l.phone = ${phone}`

beforeAll(async () => {
  t = await buildTestApp({
    provider,
    ai,
    clock,
    constants: { BOT_PRIVACY_NOTICE: true },
  })
  const a = await registerTenant(t.app)
  const [row] = await t.admin<{ name: string }[]>`
    select name from public.tenants where id = ${a.tenantId}`
  A = {
    tenantId: a.tenantId,
    channelId: await connectDefaultChannel(t, a.tenantId),
    name: row?.name ?? '',
  }
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  provider.state.failTexts = 0
  provider.state.permanentFail = false
  ai.runs.splice(0)
  t.queue.clear()
})

describe('aviso de privacidad del asistente ', () => {
  it('primer contacto: aviso con la inmobiliaria y el enlace ANTES de la respuesta, y evidencia', async () => {
    await converse('Hola, busco apartamento')
    const texts = provider.texts()
    expect(texts).toHaveLength(2)
    // una línea (responsable, IA, finalidad y el enlace con los derechos), sin tarjeta.
    expect(texts[0]).toContain(`asistente virtual de ${A.name}`)
    expect(texts[0]).toContain('autorizas el uso de tus datos')
    expect(texts[0]).toContain(`${SITE}/aviso-de-privacidad`)
    expect(texts[0]?.length).toBeLessThan(220)
    const [notice] = provider.sent.filter((x) => x.kind === 'text')
    expect(notice?.opts).toEqual({ linkPreview: false })
    expect(texts[1]).toBe('Respuesta a: Hola, busco apartamento')
    expect(await consentsOf(CLIENT)).toEqual([
      {
        purpose: 'messaging_notice',
        channel: 'whatsapp',
        consent_version: CONSENT_TEXTS.messaging_notice.version,
        text_sha256: consentTextSha256('messaging_notice'),
        document: 'notice',
        ip: null,
      },
    ])
  })

  it('no se repite en los mensajes siguientes', async () => {
    await converse('¿Tienen en Laureles?')
    expect(provider.texts()).toEqual(['Respuesta a: ¿Tienen en Laureles?'])
    expect(await consentsOf(CLIENT)).toHaveLength(1)
  })

  it('si el cliente ya autorizó en el portal, no se envía el aviso', async () => {
    const phone = '+573007770022'
    const [lead] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, name, source)
      values (${A.tenantId}, ${phone}, 'Desde el portal', 'web') returning id`
    await t.admin`
      insert into public.consent_records
        (tenant_id, subject_type, subject_id, purpose, channel, consent_version, text_sha256,
         document, document_version)
      values (${A.tenantId}, 'lead', ${lead?.id ?? ''}, 'portal_interest', 'web',
              ${CONSENT_TEXTS.portal_interest.version}, ${consentTextSha256('portal_interest')},
              'privacy', '2.0')`
    await converse('Hola, dejé mis datos en la página', phone)
    expect(provider.texts()).toEqual(['Respuesta a: Hola, dejé mis datos en la página'])
    expect(await consentsOf(phone)).toHaveLength(1)
  })

  it('si el aviso no sale, no queda evidencia y se intenta en el siguiente turno', async () => {
    const phone = '+573007770033'
    provider.state.permanentFail = true
    await converse('hola', phone)
    expect(await consentsOf(phone)).toHaveLength(0)
    provider.state.permanentFail = false
    provider.clear()
    await converse('¿hola?', phone)
    expect(provider.texts()[0]).toContain('autorizas el uso de tus datos')
    expect(await consentsOf(phone)).toHaveLength(1)
  })

  it('Tras una revocatoria, si el equipo lo vuelve a incluir, el aviso se repite', async () => {
    const phone = '+573007770044'
    await converse('hola', phone)
    await converse('No autorizo', phone)
    const [lead] = await t.admin<{ id: string }[]>`
      select id from public.leads where tenant_id = ${A.tenantId} and phone = ${phone}`
    await t.admin`delete from public.excluded_contacts where tenant_id = ${A.tenantId}
      and phone = ${phone}`
    await t.admin`update public.conversations set bot_paused = false, status = 'active'
      where lead_id = ${lead?.id ?? ''}`
    provider.clear()
    await converse('Hola de nuevo, ya lo pensé', phone)
    const texts = provider.texts()
    expect(texts[0]).toContain('autorizas el uso de tus datos')
    expect(texts[1]).toBe('Respuesta a: Hola de nuevo, ya lo pensé')
  })
})
