import type { CopilotActionKind, CopilotQueryKind, Permission } from '@inmobiliaria/contracts'
import type { MemberRow } from '../gate'
import type { CopilotScope } from '../scope'
import {
  cancelAppointmentAction,
  confirmAppointmentAction,
  createAppointmentAction,
  rescheduleAppointmentAction,
} from './appointments'
import { completeAppointmentAction, noShowAppointmentAction } from './appointments-close'
import { listAppointmentsQuery } from './appointments-query'
import { assistantPhotosQuery, setAssistantPhotos } from './assistant-photos'
import { pauseBot, releaseChat, resumeBot, takeChat } from './chat-switches'
import { resumeAndReply, sendMessage } from './chats'
import { assignEscalationAction, resolveEscalationAction } from './escalations'
import { failLine } from './fail'
import { changeHistoryQuery } from './history'
import { createImageQuery, editImageQuery } from './image-actions'
import { analyzeImageQuery, suggestImagePromptQuery } from './image-analyze'
import { restorePhotoAction, saveImageAction } from './image-save'
import { sendImageToTeamAction } from './image-send'
import { imageVersionsQuery } from './image-versions'
import { inboxActivityQuery } from './inbox-activity'
import { createLeadAction } from './lead-create'
import { addLeadNote, assignLead, setLeadStatus } from './leads'
import { listLeadsQuery } from './leads-list'
import { setOwner } from './owner'
import { editOwner, ownerDetails } from './owner-edit'
import { addPhotos, removePhotos, setCover } from './photos'
import { photoSheetQuery, sendPhotosAction } from './photos-send'
import { createProperty, editProperty } from './property'
import { executePropertyOps, isPropertyOp } from './property-exec'
import { propertyDetailsQuery } from './property-query'
import { leadDetailsQuery } from './queries'
import { showSettingsQuery, updateAssistant, updateSettings } from './settings-actions'
import { statsQuery } from './stats'
import type { ActionCtx, ActionDef, PreparedOp, QueryDef } from './types'
import { makeVideoQuery } from './video'
import { webSearchQuery } from './web-search'

/*
 * REGISTRO de acciones del copiloto (ver types.ts). El orden es el que ve la IA.
 * más módulos del CRM (citas, leads, propietarios) y las CONSULTAS (sin SÍ).
 * paridad X1: cerrar citas pasadas, encender la IA sin responder, crear clientes y los
 * datos clave de un apartamento como consulta (COPILOTO.md §4, tabla de paridad).
 * «Fotos para WhatsApp» y la CONFIGURACIÓN del negocio y del Empleado IA (C9, §4.2).
 */
export const COPILOT_ACTIONS: Record<CopilotActionKind, ActionDef> = {
  create_property: createProperty,
  edit_property: editProperty,
  add_photos: addPhotos,
  remove_photos: removePhotos,
  set_cover: setCover,
  set_owner: setOwner,
  send_message: sendMessage,
  resume_and_reply: resumeAndReply,
  pause_bot: pauseBot,
  resume_bot: resumeBot,
  take_chat: takeChat,
  release_chat: releaseChat,
  assign_escalation: assignEscalationAction,
  resolve_escalation: resolveEscalationAction,
  create_appointment: createAppointmentAction,
  reschedule_appointment: rescheduleAppointmentAction,
  cancel_appointment: cancelAppointmentAction,
  confirm_appointment: confirmAppointmentAction,
  complete_appointment: completeAppointmentAction,
  no_show_appointment: noShowAppointmentAction,
  create_lead: createLeadAction,
  set_lead_status: setLeadStatus,
  assign_lead: assignLead,
  add_lead_note: addLeadNote,
  edit_owner: editOwner,
  set_assistant_photos: setAssistantPhotos,
  update_settings: updateSettings,
  update_assistant: updateAssistant,
  // imágenes con IA (guardar con SÍ, recuperar la original) y todas las fotos juntas.
  save_image: saveImageAction,
  restore_photo: restorePhotoAction,
  send_photos: sendPhotosAction,
  // enviar una imagen a otro destino del equipo (con SÍ).
  send_image_to_team: sendImageToTeamAction,
}

export const COPILOT_QUERIES: Record<CopilotQueryKind, QueryDef> = {
  property_details: propertyDetailsQuery,
  list_appointments: listAppointmentsQuery,
  lead_details: leadDetailsQuery,
  owner_details: ownerDetails,
  change_history: changeHistoryQuery,
  list_leads: listLeadsQuery,
  inbox_activity: inboxActivityQuery,
  stats: statsQuery,
  assistant_photos: assistantPhotosQuery,
  show_settings: showSettingsQuery,
  // vistas previas con IA (permiso propio de la persona), análisis, versiones y mosaico.
  edit_image: editImageQuery,
  create_image: createImageQuery,
  analyze_image: analyzeImageQuery,
  suggest_image_prompt: suggestImagePromptQuery,
  image_versions: imageVersionsQuery,
  photo_sheet: photoSheetQuery,
  // video 9:16 para estados / reels (servicio `media`, sin IA; tope diario por inmobiliaria).
  make_video: makeVideoQuery,
  // búsqueda en internet con fuentes (solo si está encendida y hay buscador: `offer`).
  web_search: webSearchQuery,
}

/*
 * Auditoría A1: permiso del PANEL que exige cada acción y consulta (`ROLE_PERMISSIONS` del rol con
 * que actúa la persona, scope.ts). Se verifica al ofrecerla a la IA, al proponer y al confirmar.
 */
export const ACTION_PERMISSIONS: Record<CopilotActionKind, readonly Permission[]> = {
  create_property: ['properties:write'],
  edit_property: ['properties:write'],
  add_photos: ['properties:write'],
  remove_photos: ['properties:write'],
  set_cover: ['properties:write'],
  set_owner: ['properties:write', 'owners:write'],
  send_message: ['conversations:write'],
  resume_and_reply: ['conversations:write'],
  pause_bot: ['conversations:write'],
  resume_bot: ['conversations:write'],
  take_chat: ['conversations:write'],
  release_chat: ['conversations:write'],
  assign_escalation: ['escalations:manage'],
  resolve_escalation: ['escalations:manage'],
  create_appointment: ['appointments:write'],
  reschedule_appointment: ['appointments:write'],
  cancel_appointment: ['appointments:write'],
  confirm_appointment: ['appointments:write'],
  complete_appointment: ['appointments:write'],
  no_show_appointment: ['appointments:write'],
  create_lead: ['leads:write'],
  set_lead_status: ['leads:write'],
  assign_lead: ['leads:write'],
  add_lead_note: ['leads:write'],
  edit_owner: ['owners:write'],
  // lo mismo que el panel (ficha › Fotos para WhatsApp; Configuración; Empleado IA). Cada
  // área exige además el permiso de SU pantalla (`COPILOT_SETTINGS_PERMISSIONS`).
  set_assistant_photos: ['properties:write'],
  update_settings: ['settings:manage'],
  update_assistant: ['assistant:configure'],
  // guardar o recuperar una foto = editar la publicación; enviar todas = verla.
  save_image: ['properties:write'],
  restore_photo: ['properties:write'],
  send_photos: ['properties:read'],
  // Ver la imagen y ESCRIBIR por la línea de WhatsApp (como enviar un mensaje): un
  // usuario «solo lectura» no envía nada a otros chats. Además, el nivel de cambios y el SÍ.
  send_image_to_team: ['properties:read', 'conversations:write'],
}

export const QUERY_PERMISSIONS: Record<CopilotQueryKind, readonly Permission[]> = {
  // lo mismo que la ficha del panel.
  property_details: ['properties:read'],
  list_appointments: ['appointments:read'],
  lead_details: ['leads:read'],
  owner_details: ['owners:read'],
  // lo de la auditoría además exige `audit:read` (se verifica dentro: sin él, solo lo propio).
  change_history: ['properties:read'],
  // lo mismo que exige el panel (tablero de Leads y Dashboard).
  list_leads: ['leads:read'],
  stats: ['dashboard:read'],
  // lo mismo que ver la Bandeja en el panel (`GET /v1/inbox`).
  inbox_activity: ['conversations:read'],
  // la ficha del panel; ver la configuración (cada área, además, el permiso de su pantalla).
  assistant_photos: ['properties:read'],
  show_settings: ['settings:read'],
  // además del permiso PROPIO de la persona (canImages / canAnalyze, se verifica dentro).
  edit_image: ['properties:read'],
  create_image: ['properties:read'],
  analyze_image: ['properties:read'],
  suggest_image_prompt: ['properties:read'],
  image_versions: ['properties:read'],
  photo_sheet: ['properties:read'],
  // lo mismo que ver la ficha y sus fotos en el panel (no cambia nada).
  make_video: ['properties:read'],
  // cualquier persona del copiloto (no lee datos de la inmobiliaria); la habilita el
  // interruptor «Búsqueda en internet» (apagado = ni se ofrece) y el tope diario.
  web_search: [],
}

/** ¿El rol con que actúa la persona tiene los permisos del panel para esta acción? */
export const scopeAllows = (scope: CopilotScope, kind: CopilotActionKind) =>
  ACTION_PERMISSIONS[kind].every((p) => scope.can(p))

export const scopeAllowsQuery = (scope: CopilotScope, kind: CopilotQueryKind) =>
  QUERY_PERMISSIONS[kind].every((p) => scope.can(p))

export const isActionKind = (k: string): k is CopilotActionKind => Object.hasOwn(COPILOT_ACTIONS, k)
export const isQueryKind = (k: string): k is CopilotQueryKind => Object.hasOwn(COPILOT_QUERIES, k)

/**
 * Lo que ESTA persona puede pedir. «Solo consultar» → ninguna acción. Punto de extensión: aquí se
 * podrán acotar acciones por persona (p. ej. solo fotos) sin tocar el pipeline.
 */
export function allowedActions(member: MemberRow, scope: CopilotScope): ActionDef[] {
  if (!member.canEdit) return []
  return Object.values(COPILOT_ACTIONS).filter(
    (a) => !a.internal && (!a.needsUser || scope.teamUser) && scopeAllows(scope, a.kind),
  )
}

/**
 * Lo que se le ofrece a la IA según el estado de la inmobiliaria (features.ts). la búsqueda
 * en internet solo existe para la IA si está encendida y hay buscador; sin `offer`, no se ofrece.
 */
export interface QueryOffer {
  webSearch?: boolean
}

/** consultas que ESTA persona puede pedir (las de datos personales, solo con nivel de cambios). */
export function allowedQueries(
  member: MemberRow,
  scope: CopilotScope,
  offer: QueryOffer = {},
): QueryDef[] {
  return Object.values(COPILOT_QUERIES).filter(
    (q) =>
      (q.level === 'query' || member.canEdit) &&
      scopeAllowsQuery(scope, q.kind) &&
      (q.kind !== 'web_search' || offer.webSearch === true),
  )
}

export function capabilitiesFor(member: MemberRow, scope: CopilotScope, offer: QueryOffer = {}) {
  return [
    ...allowedQueries(member, scope, offer).map((q) => ({
      name: q.kind,
      mode: 'query' as const,
      description: q.description,
      params: q.params,
    })),
    ...allowedActions(member, scope).map((a) => ({
      name: a.kind,
      mode: 'change' as const,
      description: a.description,
      params: a.params,
    })),
  ]
}

/**
 * Ejecuta una propuesta confirmada: primero todo lo de publicaciones agrupado (property-exec.ts) y
 * después cada acción en su orden. Un error de una acción se informa y no frena las demás.
 */
export async function executeOps(ctx: ActionCtx, ops: PreparedOp[]): Promise<string[]> {
  const lines = await executePropertyOps(ctx, ops.filter(isPropertyOp))
  for (const op of ops.filter((o) => !isPropertyOp(o))) {
    try {
      lines.push(await COPILOT_ACTIONS[op.kind].execute(ctx, op.payload))
    } catch (err) {
      lines.push(`⚠️ ${await failLine(ctx, op.kind, err)}`)
    }
  }
  return lines
}
