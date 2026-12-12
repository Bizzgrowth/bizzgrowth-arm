import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'

/*
 * CÓDIGO DE VINCULACIÓN del copiloto del equipo (docs/arquitectura/COPILOTO.md §1).
 * WhatsApp oculta cada vez más el número (llega solo el LID `…@lid`) y Evolution no permite
 * traducir LID → número de forma confiable. Para que el copiloto reconozca a una persona
 * autorizada, el administrador genera en el panel un código de un solo uso y la persona lo envía
 * desde SU WhatsApp a la línea: «COPILOTO 482913». Eso prueba que tiene ese WhatsApp y el
 * copiloto anota su LID (nunca se deduce de los datos de los clientes: un asesor puede editarlos).
 *
 *   POST /v1/tenant/copilot/members/:id/pairing-code → 201 CopilotPairingCode (settings:manage)
 */

/** Minutos que vale un código. */
export const COPILOT_PAIRING_MINUTES = 15

/** Estados de un código: vigente, ya usado o invalidado (se generó otro o hubo un rechazo). */
export const COPILOT_PAIRING_STATUSES = ['pending', 'used', 'revoked'] as const
export type CopilotPairingStatus = (typeof COPILOT_PAIRING_STATUSES)[number]

/** Antifuerza bruta: intentos FALLIDOS por hora (después se ignoran en silencio). */
export const COPILOT_PAIRING_LIMITS = { perSenderPerHour: 5, perTenantPerHour: 20 } as const

/** Palabra que antecede al código en el mensaje. */
export const COPILOT_PAIRING_WORD = 'COPILOTO'

export const copilotPairingCodeSchema = z.object({
  memberId: uuidSchema,
  memberName: z.string(),
  /** El código en claro: solo viaja en esta respuesta (en la base queda su HMAC). */
  code: z.string().regex(/^\d{6}$/),
  expiresAt: isoDateTimeSchema,
  /** Celular de la línea de WhatsApp por QR a la que se envía (null = no hay una conectada). */
  linePhone: z.string().nullable(),
  /** Mensaje exacto que la persona debe enviar («COPILOTO 482913»). */
  message: z.string(),
})
export type CopilotPairingCode = z.infer<typeof copilotPairingCodeSchema>

/** ¿El WhatsApp de la persona ya está reconocido? (tiene LID o ya escribió y se le reconoció). */
export const isCopilotMemberRecognized = (m: { lid: string | null; lastSeenAt: string | null }) =>
  Boolean(m.lid || m.lastSeenAt)

/*
 * INTERRUPTORES con efecto inmediato (docs/arquitectura/COPILOTO.md §1):
 *   GET  /v1/tenant/copilot/settings                 → CopilotSwitch (general de la inmobiliaria)
 *   PUT  /v1/tenant/copilot/settings                 CopilotSwitch → CopilotSwitch
 *   POST /v1/tenant/copilot/members/:id/disconnect   → CopilotMember («Desconectar WhatsApp»)
 * Por persona: `PATCH /v1/tenant/copilot/members/:id` con `status` (autorizada = encendida).
 * Apagar cancela las propuestas pendientes e invalida los códigos; encender no revive nada.
 */
export const copilotSwitchSchema = z.object({ enabled: z.boolean() })
export type CopilotSwitch = z.infer<typeof copilotSwitchSchema>
export const copilotSwitchInputSchema = z.strictObject({ enabled: z.boolean() })
