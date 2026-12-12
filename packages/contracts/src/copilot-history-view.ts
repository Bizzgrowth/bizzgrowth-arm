import { z } from 'zod'
import { assistantTraceSchema } from './assistant-trace'
import { isoDateTimeSchema, uuidSchema } from './common'
import { COPILOT_ACTION_KINDS } from './copilot'
import { messageMediaSchema } from './message-media'

/*
 * Lo que la Bandeja › «Copiloto» necesita para verse COMO UN CHAT de clientes (con fotos,
 * persona y tipo de cada mensaje): quién es cada persona (nombre,
 * celular enmascarado, nivel, usuario del equipo, conectada), el tipo de cada mensaje (texto, foto,
 * nota de voz) con su multimedia en el MISMO formato que los adjuntos de la Bandeja
 * (`messageMediaSchema`: la API firma las URL privadas solo para quien puede leerlas) y cada
 * propuesta como tarjeta (operaciones con antes → después, apartamento enlazado y fotos), y la
 * TRAZA DE LA IA de cada pedido (regla E5), con el mismo formato que la del Empleado IA.
 */

/** Tipo de un mensaje del copiloto (lo que se dibuja en la burbuja). */
/** `video` = el video para estados que armó el copiloto. */
export const COPILOT_MESSAGE_KINDS = ['text', 'image', 'document', 'voice', 'video'] as const
export type CopilotMessageKind = (typeof COPILOT_MESSAGE_KINDS)[number]

/** Nivel de la persona en el copiloto (null en la persona quitada de la lista). */
export const COPILOT_PERSON_LEVELS = ['query', 'edit', 'none'] as const
export const COPILOT_PERSON_LEVEL_LABELS: Record<(typeof COPILOT_PERSON_LEVELS)[number], string> = {
  query: 'Solo consultar',
  edit: 'Consultar y hacer cambios',
  none: 'Sin permisos',
}

/** Persona del equipo que le escribe al copiloto (autor de los pedidos y cabecera del chat). */
export const copilotPersonSchema = z.object({
  /** null = la persona ya se quitó del copiloto (su historial se conserva, A7). */
  memberId: uuidSchema.nullable(),
  name: z.string(),
  /** Celular ENMASCARADO (`+57••••••01`); null si WhatsApp oculta su número. */
  phone: z.string().nullable(),
  level: z.enum(COPILOT_PERSON_LEVELS).nullable(),
  /** `removed` = quitada de la lista. */
  status: z.enum(['authorized', 'excluded', 'removed']),
  /** Su WhatsApp ya se reconoció (LID aprendido o ya escribió). */
  connected: z.boolean(),
  /** Usuario del equipo al que corresponde (nombre y foto de perfil). */
  user: z.object({ name: z.string(), avatarUrl: z.string().nullable() }).nullable(),
})
export type CopilotPerson = z.infer<typeof copilotPersonSchema>

/** Apartamento enlazado (ficha del panel: `/properties/<id>`). */
export const copilotPropertyRefSchema = z.object({ id: uuidSchema, title: z.string() })
export type CopilotPropertyRef = z.infer<typeof copilotPropertyRefSchema>

/**
 * Estado de la foto de un mensaje:
 *  - `saved`: quedó en un apartamento (se ve la miniatura y el enlace a la ficha);
 *  - `sent`: el copiloto la envió («muéstrame la 3»);
 *  - `discarded`: solo se guardó la referencia de WhatsApp y no se usó en un cambio (no se descarga);
 *  - `removed`: se guardó pero ya no existe (la quitaron del apartamento).
 */
export const COPILOT_PHOTO_STATES = ['saved', 'sent', 'discarded', 'removed'] as const
export type CopilotPhotoState = (typeof COPILOT_PHOTO_STATES)[number]

export const copilotMessageViewFields = {
  /** tipo del mensaje. */
  kind: z.enum(COPILOT_MESSAGE_KINDS),
  /** la persona (pedidos); null en las respuestas del copiloto y los intentos ignorados. */
  author: copilotPersonSchema.nullable(),
  /** foto o nota de voz visible (formato de la Bandeja; privada = URL firmada). */
  media: messageMediaSchema.nullable(),
  /** estado de la foto (null si no es una foto). */
  photo: z.enum(COPILOT_PHOTO_STATES).nullable(),
  /** apartamento donde quedó la foto (o del que es la foto enviada). */
  property: copilotPropertyRefSchema.nullable(),
  /**
   * Regla E5: traza de la IA del turno que atendió este pedido (intención, consultas,
   * operaciones, reintento, errores, tiempo y consumo), la MISMA de los chats de clientes.
   */
  trace: assistantTraceSchema.nullable(),
}

/** Foto de una propuesta (agregar, quitar o portada) con su miniatura si existe. */
export const copilotProposalPhotoSchema = z.object({
  /** Número de la foto (en el pedido al agregar; en el apartamento al quitar u ordenar). */
  n: z.number().int().positive(),
  role: z.enum(['add', 'remove', 'cover']),
  url: z.string().nullable(),
  thumbUrl: z.string().nullable(),
  /** `pending`: aún no se guarda (propuesta sin confirmar); `discarded`: nunca se guardó. */
  state: z.enum(['saved', 'pending', 'discarded', 'removed']),
})
export type CopilotProposalPhoto = z.infer<typeof copilotProposalPhotoSchema>

/** Un cambio «campo: antes → después» de la propuesta (sin el formato de WhatsApp). */
export const copilotChangeSchema = z.object({
  label: z.string().max(200),
  before: z.string().max(4000),
  after: z.string().max(4000),
})
export type CopilotChange = z.infer<typeof copilotChangeSchema>

/** Una operación de la propuesta (un SÍ puede confirmar varias). */
export const copilotProposalOpSchema = z.object({
  kind: z.enum(COPILOT_ACTION_KINDS),
  /** Título de la operación (primera línea del resumen, sin formato). */
  title: z.string().max(500),
  /** Cambios con antes → después. */
  changes: z.array(copilotChangeSchema).max(60),
  /** Otras líneas del resumen (destinatario, texto del mensaje, nota…). */
  lines: z.array(z.string().max(4000)).max(60),
  property: copilotPropertyRefSchema.nullable(),
  photos: z.array(copilotProposalPhotoSchema).max(40),
})
export type CopilotProposalOp = z.infer<typeof copilotProposalOpSchema>

export const copilotProposalViewFields = {
  /** la persona que la pidió. */
  author: copilotPersonSchema.nullable(),
  /** operaciones como tarjeta rica (vacío en propuestas sin detalle). */
  ops: z.array(copilotProposalOpSchema).max(20),
  /** quién la confirmó con el SÍ (solo quien la pide puede confirmarla). */
  confirmedBy: z.string().nullable(),
  confirmedAt: isoDateTimeSchema.nullable(),
}

/** Cabecera de un chat directo (la persona) y tipo del último mensaje (para la lista). */
export const copilotChatViewFields = {
  /** la persona del chat directo (null en un grupo). */
  person: copilotPersonSchema.nullable(),
  /** tipo del último mensaje (null si fue un intento ignorado). */
  lastKind: z.enum(COPILOT_MESSAGE_KINDS).nullable(),
}
