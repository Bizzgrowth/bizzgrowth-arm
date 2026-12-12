import { z } from 'zod'
import { isoDateTimeSchema, normalizePhone, uuidSchema } from './common'

/*
 * COPILOTO DEL EQUIPO POR WHATSAPP (docs/arquitectura/COPILOTO.md). En el grupo de WhatsApp
 * de la inmobiliaria (o un celular registrado) el Empleado IA responde SOLO cuando lo mencionan con
 * @ o le responden (citan) un mensaje suyo, y SOLO a las PERSONAS AUTORIZADAS que la inmobiliaria
 * registra aquí. Consulta fichas, citas y chats; mejora mensajes y los envía al cliente; edita
 * cualquier dato de un apartamento mostrando antes → después y guardando solo tras el SÍ de la
 * misma persona. Todo se gestiona en el panel (Configuración › Notificaciones), nada en código:
 *   - dónde atiende: destinos de los avisos con el tema `copilot` (grupo o celular);
 *   - a quién: esta lista (nombre, celular y/o LID, autorizada/excluida, permisos).
 *
 *   GET    /v1/tenant/copilot                → CopilotConfig        (settings:manage)
 *   POST   /v1/tenant/copilot/members        CopilotMemberInput → 201 CopilotMember
 *   PATCH  /v1/tenant/copilot/members/:id    CopilotMemberUpdate → CopilotMember
 *   DELETE /v1/tenant/copilot/members/:id    → { id, deleted: true }
 */

export const COPILOT_MEMBER_STATUSES = ['authorized', 'excluded'] as const
export type CopilotMemberStatus = (typeof COPILOT_MEMBER_STATUSES)[number]
export const COPILOT_MEMBER_STATUS_LABELS: Record<CopilotMemberStatus, string> = {
  authorized: 'Autorizada',
  excluded: 'Excluida',
}
/** Personas por inmobiliaria. */
export const COPILOT_MAX_MEMBERS = 100
/** Minutos que espera una propuesta (editar o enviar) antes de vencer. */
export const COPILOT_PROPOSAL_MINUTES = 10

/*
 * Acciones con confirmación (registro de acciones del copiloto, `apps/api/src/modules/copilot/
 * actions`): cada una pide el SÍ de la misma persona y llama al MISMO servicio del panel. Para
 * sumar un módulo del CRM se agrega aquí su nombre y su definición en el registro.
 */
export const COPILOT_ACTION_KINDS = [
  'create_property',
  'edit_property',
  'add_photos',
  'remove_photos',
  'set_cover',
  'set_owner',
  'send_message',
  'resume_and_reply',
  'pause_bot',
  'take_chat',
  'release_chat',
  'assign_escalation',
  'resolve_escalation',
  // citas, leads y propietarios.
  'create_appointment',
  'reschedule_appointment',
  'cancel_appointment',
  'confirm_appointment',
  'set_lead_status',
  'assign_lead',
  'add_lead_note',
  'edit_owner',
  // Paridad X1: cerrar citas que ya pasaron, encender la IA sin responder y crear clientes.
  'complete_appointment',
  'no_show_appointment',
  'resume_bot',
  'create_lead',
  // «Fotos para WhatsApp» de un apartamento y la CONFIGURACIÓN (C9): la del negocio
  // (`settings:manage`) y la del Empleado IA (`assistant:configure`, se publica al confirmar).
  'set_assistant_photos',
  'update_settings',
  'update_assistant',
  // guardar en una publicación una imagen editada o creada con IA (vista previa del chat).
  'save_image',
  // enviar TODAS las fotos de una publicación en tandas (no cambia nada, pero son muchas:
  // primero «Son 36 fotos. ¿Te las mando todas?» y el SÍ de la misma persona).
  'send_photos',
  // «recupera la original»: vuelve a poner la foto que reemplazó una imagen con IA.
  'restore_photo',
  // enviar una vista previa o una foto a OTRO grupo o número del equipo ya registrado.
  'send_image_to_team',
] as const
export type CopilotActionKind = (typeof COPILOT_ACTION_KINDS)[number]

/*
 * CONSULTAS del registro: se responden al momento, SIN propuesta ni SÍ (no cambian nada).
 * Las que muestran datos personales (la ficha de un propietario, Ley 1581) exigen el nivel
 * «Consultar y hacer cambios»; el resto, cualquier persona autorizada.
 */
export const COPILOT_QUERY_KINDS = [
  'list_appointments',
  'lead_details',
  'owner_details',
  // historial de cambios (solo lectura: registro de auditoría).
  'change_history',
  // clientes con su estado (tablero de Leads) y las estadísticas del Dashboard.
  'list_leads',
  'stats',
  // Campaña B26: datos clave de un apartamento como consulta (varias preguntas).
  'property_details',
  // mensajes de clientes que llegaron en un periodo (lo de la Bandeja).
  'inbox_activity',
  // qué fotos envía el Empleado IA de un apartamento y cómo está una configuración.
  'assistant_photos',
  'show_settings',
  // imágenes con IA (sin SÍ: el resultado es una VISTA PREVIA; guardar es `save_image`).
  // Exigen el permiso propio de la persona (`canImages` / `canAnalyze`), no el nivel de cambios.
  'edit_image',
  'create_image',
  'analyze_image',
  // Prompt de edición listo para copiar (solo texto, con la cadena de texto configurada).
  'suggest_image_prompt',
  // Versiones de una foto («muéstrame las versiones de la 3») y «vuelve a la versión 2».
  'image_versions',
  // Mosaico numerado (hoja de contacto) o PDF con todas las fotos de una publicación (sin IA).
  'photo_sheet',
  // video corto 9:16 para estados de WhatsApp / reels con las fotos y los datos reales de la
  // ficha (servicio `media`, sin IA de imágenes). Solo lectura: sin SÍ, con tope diario.
  'make_video',
  // búsqueda en internet (SearXNG propio) con fuentes; solo el equipo, apagada por defecto.
  'web_search',
] as const
export type CopilotQueryKind = (typeof COPILOT_QUERY_KINDS)[number]

/**
 * datos del propietario que el copiloto puede cambiar: los del formulario del panel
 * (`ownerUpdateSchema` + `updateOwner`, misma validación). Fuera: teléfonos adicionales y la
 * disponibilidad por franjas («eso se cambia en la plataforma»). El panel no tiene documento.
 */
export const COPILOT_OWNER_FIELDS = {
  name: 'Nombre',
  phone: 'Celular',
  email: 'Correo',
  contactPreference: 'Cómo prefiere que lo contacten',
  availabilityNotes: 'Notas de disponibilidad',
  requiresVisitApproval: 'Aprueba cada visita',
} as const
export type CopilotOwnerField = keyof typeof COPILOT_OWNER_FIELDS
export const isCopilotOwnerField = (k: string): k is CopilotOwnerField =>
  Object.hasOwn(COPILOT_OWNER_FIELDS, k)

/** LID de WhatsApp: solo dígitos (se acepta pegado con `@lid`). */
const LID_RE = /^\d{5,25}$/
export function normalizeLid(raw: string | null | undefined): string | null {
  const v = (raw ?? '').trim().replace(/@lid$/i, '').replace(/:\d+$/, '')
  return LID_RE.test(v) ? v : null
}

const nameSchema = z.string().trim().min(2, 'Escribe el nombre').max(80, 'Máximo 80 caracteres')
const phoneInput = z
  .string()
  .trim()
  .max(40)
  .nullable()
  .optional()
  .transform((v, ctx) => {
    if (!v) return null
    const phone = normalizePhone(v)
    if (!phone) {
      ctx.addIssue({ code: 'custom', message: 'Celular inválido (usa +57 300 123 4567)' })
      return z.NEVER
    }
    return phone
  })
const lidInput = z
  .string()
  .trim()
  .max(40)
  .nullable()
  .optional()
  .transform((v, ctx) => {
    if (!v) return null
    const lid = normalizeLid(v)
    if (!lid) {
      ctx.addIssue({ code: 'custom', message: 'Identificador de WhatsApp inválido' })
      return z.NEVER
    }
    return lid
  })

export const copilotMemberInputSchema = z
  .strictObject({
    name: nameSchema,
    phone: phoneInput,
    /** LID (número oculto de WhatsApp): lo aprende el copiloto o se copia de «Intentos». */
    lid: lidInput,
    status: z.enum(COPILOT_MEMBER_STATUSES).default('authorized'),
    canQuery: z.boolean().default(true),
    canEdit: z.boolean().default(false),
    /** crear y editar imágenes con IA (gasta saldo). Apagado por defecto. */
    canImages: z.boolean().default(false),
    /** analizar imágenes (describir o revisar una foto). Apagado por defecto. */
    canAnalyze: z.boolean().default(false),
    /** Usuario del equipo al que corresponde (opcional; solo para reconocerlo). */
    userId: uuidSchema.nullable().optional(),
  })
  .refine((v) => Boolean(v.phone || v.lid), {
    path: ['phone'],
    message: 'Escribe el celular de la persona',
  })
export type CopilotMemberInput = z.input<typeof copilotMemberInputSchema>

export const copilotMemberUpdateSchema = z
  .strictObject({
    name: nameSchema,
    phone: phoneInput,
    lid: lidInput,
    status: z.enum(COPILOT_MEMBER_STATUSES),
    canQuery: z.boolean(),
    canEdit: z.boolean(),
    canImages: z.boolean(),
    canAnalyze: z.boolean(),
    /** Vincular (o desvincular con null) a un usuario del equipo: tomar chats y escalaciones. */
    userId: uuidSchema.nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nada que actualizar')
export type CopilotMemberUpdate = z.input<typeof copilotMemberUpdateSchema>

export const copilotMemberSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  phone: z.string().nullable(),
  lid: z.string().nullable(),
  status: z.enum(COPILOT_MEMBER_STATUSES),
  canQuery: z.boolean(),
  canEdit: z.boolean(),
  /** permisos propios de imágenes (apagados por defecto). */
  canImages: z.boolean(),
  canAnalyze: z.boolean(),
  userId: uuidSchema.nullable(),
  lastSeenAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
})
export type CopilotMember = z.infer<typeof copilotMemberSchema>

/** Alguien que escribió al copiloto sin estar autorizado (para autorizarlo con un clic). */
export const copilotUnknownSenderSchema = z.object({
  name: z.string().nullable(),
  phone: z.string().nullable(),
  lid: z.string().nullable(),
  lastAt: isoDateTimeSchema,
  attempts: z.number().int(),
})
export type CopilotUnknownSender = z.infer<typeof copilotUnknownSenderSchema>

export const copilotConfigSchema = z.object({
  members: z.array(copilotMemberSchema),
  /** Últimos 7 días, sin el texto de lo que escribieron. */
  unknownSenders: z.array(copilotUnknownSenderSchema),
  /** Usuarios activos del equipo con celular que aún no están en la lista. */
  teamCandidates: z.array(z.object({ userId: uuidSchema, name: z.string(), phone: z.string() })),
  /** Usuarios activos del equipo (para vincular una persona autorizada a su usuario). */
  team: z.array(z.object({ userId: uuidSchema, name: z.string(), role: z.string() })),
  /** ¿Hay algún grupo o celular con el tema «Copiloto del equipo»? */
  hasTargets: z.boolean(),
  /**
   * grupos donde no se pudo identificar la línea (su LID: sin él, la mención @ no la despierta).
   * Últimos 7 días, solo mientras la línea siga sin LID.
   */
  lineIssues: z.array(z.object({ group: z.string(), message: z.string(), at: isoDateTimeSchema })),
})
export type CopilotConfig = z.infer<typeof copilotConfigSchema>

/*
 * Datos del apartamento que el copiloto puede cambiar: los mismos del formulario de la propiedad
 * (con la misma validación, `propertyUpdateSchema` + `updateProperty`). Fuera: fotos, videos, la
 * selección del asistente, el propietario, el contacto de visitas, el código, la moneda, el país y
 * las coordenadas del mapa («eso se cambia en la plataforma»).
 */
export const COPILOT_PROPERTY_FIELDS = {
  title: 'Título',
  description: 'Descripción',
  propertyType: 'Tipo',
  operationType: 'Operación',
  isForSale: 'En venta',
  isForRent: 'En arriendo',
  price: 'Precio',
  rentPrice: 'Precio de arriendo',
  adminFee: 'Administración',
  stratum: 'Estrato',
  address: 'Dirección',
  city: 'Ciudad',
  state: 'Departamento',
  zone: 'Zona o barrio',
  bedrooms: 'Habitaciones',
  bathrooms: 'Baños',
  parkingSpots: 'Parqueaderos',
  storageRooms: 'Depósitos',
  totalArea: 'Área total (m²)',
  builtArea: 'Área construida (m²)',
  yearBuilt: 'Año de construcción',
  amenities: 'Amenidades',
  status: 'Estado',
  isFeatured: 'Destacada',
} as const
export type CopilotPropertyField = keyof typeof COPILOT_PROPERTY_FIELDS
export const COPILOT_PROPERTY_FIELD_KEYS = Object.keys(
  COPILOT_PROPERTY_FIELDS,
) as CopilotPropertyField[]
export const isCopilotPropertyField = (k: string): k is CopilotPropertyField =>
  Object.hasOwn(COPILOT_PROPERTY_FIELDS, k)
