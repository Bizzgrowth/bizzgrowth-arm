import type { CopilotVoicePin, CopilotVoicePinInput } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import { copilotMembers, copilotVoicePins } from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { pinHash, randomPin } from './secrets'

/*
 * PIN PERSONAL de las llamadas (lado del panel, solo el admin con RLS: una persona de otra
 * inmobiliaria es el mismo 404). El PIN lo escribe el admin (4–6 dígitos, no obvio) o lo genera el
 * servidor (6 dígitos al azar); se muestra UNA vez y en la base queda su HMAC. Cambiarlo borra el
 * bloqueo. Auditado sin el PIN.
 */

export async function setVoicePin(
  scope: Scope,
  serverSecret: string,
  memberId: string,
  input: CopilotVoicePinInput,
): Promise<CopilotVoicePin> {
  const tenantId = scope.auth.tenant.id
  const pin = input.pin ?? randomPin()
  return scope.db.run(async (tx) => {
    const [m] = await tx.select().from(copilotMembers).where(eq(copilotMembers.id, memberId))
    if (!m) throw errors.notFound('Persona')
    const hash = pinHash(serverSecret, tenantId, m.id, pin)
    await tx
      .insert(copilotVoicePins)
      .values({ memberId: m.id, tenantId, pinHash: hash })
      .onConflictDoUpdate({
        target: copilotVoicePins.memberId,
        set: { pinHash: hash, failedAttempts: 0, lockedUntil: null },
      })
    await audit(tx, scope, {
      action: 'copilot_voice.pin_set',
      entity: 'copilot_member',
      entityId: m.id,
      diff: { name: m.name, generated: !input.pin },
    })
    return { memberId: m.id, memberName: m.name, pin }
  })
}

export async function clearVoicePin(scope: Scope, memberId: string): Promise<void> {
  await scope.db.run(async (tx) => {
    const [m] = await tx.select().from(copilotMembers).where(eq(copilotMembers.id, memberId))
    if (!m) throw errors.notFound('Persona')
    await tx.delete(copilotVoicePins).where(eq(copilotVoicePins.memberId, m.id))
    await audit(tx, scope, {
      action: 'copilot_voice.pin_removed',
      entity: 'copilot_member',
      entityId: m.id,
      diff: { name: m.name },
    })
  })
}
