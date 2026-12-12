import { createHmac, randomInt } from 'node:crypto'
import {
  COPILOT_PAIRING_MINUTES,
  COPILOT_PAIRING_WORD,
  type CopilotPairingCode,
} from '@inmobiliaria/contracts'
import { and, desc, eq, sql } from 'drizzle-orm'
import { copilotMembers, copilotPairingCodes, whatsappChannels } from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'

/*
 * CÓDIGO DE VINCULACIÓN (lado del panel). WhatsApp oculta cada vez más el número del
 * remitente (llega solo `…@lid`) y Evolution no traduce LID → número de forma confiable; tampoco
 * se deduce de los datos de los clientes (un asesor los puede editar → suplantación). La persona
 * PRUEBA que tiene ese WhatsApp enviando a la línea «COPILOTO 482913» (pairing-redeem.ts).
 *
 * El código: 6 dígitos al azar (CSPRNG), un solo uso, 15 minutos, uno vigente por persona (generar
 * otro invalida el anterior). En la base solo queda su HMAC-SHA-256 con una clave derivada del
 * secreto del servidor y la inmobiliaria: nunca en claro, ni en la auditoría ni en el log.
 */

/** Clave propia del código (derivada del secreto de Better Auth, como los códigos de 2FA). */
const pairingKey = (secret: string) =>
  createHmac('sha256', secret).update('inmo:copilot-pairing:v1').digest()

/** HMAC del código de ESA inmobiliaria (el mismo código en otra inmobiliaria da otro hash). */
export const pairingHash = (secret: string, tenantId: string, code: string) =>
  createHmac('sha256', pairingKey(secret)).update(`${tenantId}:${code}`).digest('hex')

const isUnique = (err: unknown) =>
  typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505'

export const pairingMessage = (code: string) => `${COPILOT_PAIRING_WORD} ${code}`

/**
 * Genera el código de una persona autorizada de la inmobiliaria de la sesión (RLS: la de otra
 * inmobiliaria es el mismo 404). Invalida el anterior y lo audita sin el código.
 */
export async function createPairingCode(
  scope: Scope,
  opts: { secret: string; now: Date },
  memberId: string,
): Promise<CopilotPairingCode> {
  // Dos códigos vigentes iguales en la misma inmobiliaria (1 en un millón): se genera otro.
  for (let attempt = 0; ; attempt++) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
    try {
      return await issue(scope, opts, memberId, code)
    } catch (err) {
      if (!isUnique(err) || attempt >= 4) throw err
    }
  }
}

async function issue(
  scope: Scope,
  opts: { secret: string; now: Date },
  memberId: string,
  code: string,
): Promise<CopilotPairingCode> {
  const tenantId = scope.auth.tenant.id
  const expiresAt = new Date(opts.now.getTime() + COPILOT_PAIRING_MINUTES * 60_000)
  return scope.db.run(async (tx) => {
    const [m] = await tx.select().from(copilotMembers).where(eq(copilotMembers.id, memberId))
    if (!m) throw errors.notFound('Persona')
    if (m.status !== 'authorized') {
      throw errors.conflict(
        'Esa persona está excluida: vuelve a autorizarla para conectar su WhatsApp',
      )
    }
    const revoked = await tx
      .update(copilotPairingCodes)
      .set({ status: 'revoked' })
      .where(and(eq(copilotPairingCodes.memberId, m.id), eq(copilotPairingCodes.status, 'pending')))
      .returning({ id: copilotPairingCodes.id })
    await tx.insert(copilotPairingCodes).values({
      tenantId,
      memberId: m.id,
      codeHash: pairingHash(opts.secret, tenantId, code),
      expiresAt,
      createdBy: scope.auth.userId || null,
    })
    await audit(tx, scope, {
      action: 'copilot_member.pairing_code',
      entity: 'copilot_member',
      entityId: m.id,
      // Nunca el código: solo a quién y hasta cuándo.
      diff: { name: m.name, expiresAt: expiresAt.toISOString(), replaced: revoked.length > 0 },
    })
    // La línea por QR a la que se envía (la predeterminada y conectada primero).
    const [line] = await tx
      .select({ phone: whatsappChannels.phoneNumber })
      .from(whatsappChannels)
      .where(
        and(
          eq(whatsappChannels.provider, 'evolution'),
          eq(whatsappChannels.channelType, 'whatsapp'),
        ),
      )
      .orderBy(
        desc(sql`${whatsappChannels.status} = 'connected'`),
        desc(whatsappChannels.isDefault),
      )
      .limit(1)
    return {
      memberId: m.id,
      memberName: m.name,
      code,
      expiresAt: expiresAt.toISOString(),
      linePhone: line?.phone ?? null,
      message: pairingMessage(code),
    }
  })
}
