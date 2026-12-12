import { expect } from 'vitest'
import { JOB_NAMES } from '../../src/integrations/runtime'
import { channelAad, hashSecret } from '../../src/modules/whatsapp/channels'
import { type CopilotBench, GROUP_A, LAURA, LINE_A } from './copilot'

/*
 * Reacciones del copiloto por el webhook REAL de Evolution 2.3.8 (firmado con el
 * secreto de la vía y el token de la instancia): la reacción llega como `messages.upsert` con
 * `message.reactionMessage` y la `key` del upsert trae el chat y quién reaccionó (`participant` /
 * `participantAlt` en grupo; `remoteJid` + `senderPn` en 1:1), a veces con `contextInfo` FUERA de
 * `message`. Números, LID e ids ficticios.
 */

export const LAURA_LID = '201000000000101'
export const ANA_LID = '201000000000102'
export const pnJid = (phone: string) => `${phone.slice(1)}@s.whatsapp.net`

export function copilotReactions(b: CopilotBench, o: { secret: string; token: string }) {
  let seq = 0

  /** Deja la línea A con el secreto del webhook y el token de la instancia. */
  async function signWebhook() {
    const creds = b.t.deps.cipher.encryptJson(
      { instanceToken: o.token, opsWithInstanceToken: true },
      channelAad(b.A.tenantId, b.A.channelId),
    )
    await b.t.admin`update public.whatsapp_channels set credentials_encrypted = ${creds},
      webhook_secret_hash = ${hashSecret(o.secret)} where id = ${b.A.channelId}`
  }

  /** Webhook de Evolution firmado como el real. */
  async function webhook(data: Record<string, unknown>, run = true) {
    const res = await b.t.app.request(`/webhooks/whatsapp/evolution/${b.A.channelId}`, {
      method: 'POST',
      body: JSON.stringify({ event: 'messages.upsert', instance: 'inst', data }),
      headers: {
        'x-webhook-secret': o.secret,
        apikey: o.token,
        'content-type': 'application/json',
      },
    })
    expect(res.status).toBe(200)
    if (run) await b.t.queue.runAll((n) => n === JOB_NAMES.inbound)
  }

  /** Reacción con la forma real de Evolution 2.3.8. */
  function reaction(r: {
    target: string
    emoji: string
    group?: boolean
    phone?: string
    lid?: string
    contextOutside?: boolean
  }) {
    const { phone = LAURA, lid = LAURA_LID, group = true } = r
    const chat = group ? GROUP_A : `${lid}@lid`
    return {
      key: group
        ? {
            remoteJid: chat,
            fromMe: false,
            id: `RX-${++seq}`,
            participant: `${lid}@lid`,
            participantAlt: pnJid(phone),
          }
        : { remoteJid: chat, fromMe: false, id: `RX-${++seq}`, senderPn: pnJid(phone) },
      pushName: 'Persona del equipo',
      message: {
        reactionMessage: {
          key: {
            remoteJid: chat,
            fromMe: true,
            id: r.target,
            ...(group ? { participant: pnJid(LINE_A) } : {}),
          },
          text: r.emoji,
          senderTimestampMs: String(Date.now()),
        },
        messageContextInfo: { messageSecret: 'c2VjcmV0bw==' },
      },
      ...(r.contextOutside
        ? { contextInfo: { expiration: 0, mentionedJid: [], stanzaId: null } }
        : {}),
      messageType: 'reactionMessage',
      messageTimestamp: Math.floor(Date.now() / 1000),
      source: 'android',
    }
  }

  return { signWebhook, webhook, reaction, nextSeq: () => ++seq }
}
