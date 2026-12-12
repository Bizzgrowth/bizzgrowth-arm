import { describe, expect, it } from 'vitest'
import {
  API_ROUTE_POLICIES,
  copilotHistoryEntrySchema,
  copilotVoiceInputSchema,
  copilotVoicePinInputSchema,
  isWeakVoicePin,
} from '../src'

/*
 * Contratos de las llamadas de WhatsApp al copiloto: PIN (4–6 dígitos, nada obvio),
 * ajustes, la tarjeta de la llamada en el hilo y las rutas (solo `settings:manage`).
 */

const input = {
  enabled: true,
  agentId: 'agent_01abc',
  phoneNumberId: '109876543210',
  displayNumber: '+573000000909',
  monthlyMinutes: 300,
  maxCallMinutes: 15,
  warnPercent: 80,
  rejectQrCalls: true,
}

describe('PIN', () => {
  it('obvios: repetidos y secuencias (también al revés y pasando por 0)', () => {
    for (const p of ['0000', '1111', '1234', '4321', '012345', '987654', '7890', '9012']) {
      expect(isWeakVoicePin(p), p).toBe(true)
    }
    for (const p of ['4821', '7305', '190283']) expect(isWeakVoicePin(p), p).toBe(false)
  })

  it('4–6 dígitos o ninguno (lo genera el servidor)', () => {
    expect(copilotVoicePinInputSchema.safeParse({}).success).toBe(true)
    expect(copilotVoicePinInputSchema.safeParse({ pin: '4821' }).success).toBe(true)
    for (const pin of ['123', '1234567', '12a4', '1234']) {
      expect(copilotVoicePinInputSchema.safeParse({ pin }).success, pin).toBe(false)
    }
    expect(copilotVoicePinInputSchema.safeParse({ pin: '4821', otro: 1 }).success).toBe(false)
  })
})

describe('ajustes', () => {
  it('acepta lo válido; el secreto post-llamada es opcional (ausente = se conserva)', () => {
    expect(copilotVoiceInputSchema.parse(input)).toEqual(input)
    expect(
      copilotVoiceInputSchema.parse({ ...input, postCallSecret: null }).postCallSecret,
    ).toBeNull()
  })

  it('rechaza ids y números mal escritos, y topes fuera de rango', () => {
    for (const patch of [
      { agentId: 'con espacio' },
      { phoneNumberId: '+57300' },
      { displayNumber: '3001234567' },
      { monthlyMinutes: 100_001 },
      { maxCallMinutes: 61 },
      { warnPercent: 99 },
      { postCallSecret: 'corto' },
    ]) {
      expect(
        copilotVoiceInputSchema.safeParse({ ...input, ...patch }).success,
        JSON.stringify(patch),
      ).toBe(false)
    }
  })
})

describe('hilo y rutas', () => {
  it('la tarjeta de la llamada es una entrada del hilo', () => {
    const entry = copilotHistoryEntrySchema.parse({
      type: 'call',
      id: '6f1c2a5e-0d9b-4f8e-9a51-2c3d4e5f6a7b',
      at: '2026-12-06T15:00:00.000Z',
      author: null,
      call: {
        status: 'ended',
        reason: null,
        startedAt: '2026-12-06T15:00:00.000Z',
        endedAt: '2026-12-06T15:03:20.000Z',
        durationSecs: 200,
        pinVerified: true,
        requests: 2,
        transcript: [{ role: 'person', text: 'mi pin es ••••' }],
        summarySent: true,
      },
    })
    expect(entry.type).toBe('call')
  })

  it('todas las rutas de llamadas exigen `settings:manage`', () => {
    const voice = Object.entries(API_ROUTE_POLICIES).filter(([k]) => k.includes('/copilot/voice'))
    expect(voice).toHaveLength(6)
    for (const [, perm] of voice) expect(perm).toBe('settings:manage')
  })
})
