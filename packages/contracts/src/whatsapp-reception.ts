import { z } from 'zod'

/*
 * Vigilancia de RECEPCIÓN de las líneas de WhatsApp por QR (Evolution).
 *
 * Caso típico: tras reiniciar Evolution la sesión quedó «abierta» y enviaba, pero no
 * recibía NADA (ni mensajes ni confirmaciones). La API lo detecta así: hay mensajes SALIENTES de
 * esa vía enviados hace más de `threshold_minutes` sin ninguna confirmación de WhatsApp y, desde
 * entonces, no llegó ningún evento entrante de la vía (mensajes, confirmaciones ni presencia).
 * Sin salientes no hay señal (de madrugada nadie escribe: no es una falla). Al detectarlo
 * reinicia la instancia UNA vez y espera `restart_wait_minutes`; si no vuelve a recibir, marca la
 * vía «Sin recepción» y avisa a los destinos de los avisos (uno por incidente y otro al recuperarse).
 *
 * Se edita en Configuración › WhatsApp (admin, `PATCH /v1/tenant` → `settings.whatsapp_reception`).
 */

export const whatsappReceptionSettingsSchema = z.object({
  /** Vigilancia encendida. */
  enabled: z.boolean().default(true),
  /** Minutos que un mensaje enviado puede esperar su confirmación antes de sospechar (3–240). */
  threshold_minutes: z.number().int().min(3).max(240).default(10),
  /** Minutos que se espera tras reiniciar la línea antes de avisar (2–60). */
  restart_wait_minutes: z.number().int().min(2).max(60).default(5),
})
export type WhatsappReceptionSettings = z.infer<typeof whatsappReceptionSettingsSchema>

export const WHATSAPP_RECEPTION_DEFAULTS: WhatsappReceptionSettings =
  whatsappReceptionSettingsSchema.parse({})
