import type { CopilotActionKind } from '@inmobiliaria/contracts'
import { describeError, reportFailure } from '../errors'
import type { ActionCtx } from './types'

/* línea del resultado cuando falla una acción ya confirmada (errors.ts). */

const LABEL: Partial<Record<CopilotActionKind | 'resume_bot', string>> = {
  create_property: 'No se publicó',
  edit_property: 'No se guardaron los datos',
  set_owner: 'No pude registrar el propietario',
  add_photos: 'No se actualizaron las fotos',
  send_message: 'No se envió el mensaje',
  resume_and_reply: 'No pude responderle',
  resume_bot: 'Le respondí, pero no pude encender el Empleado IA',
  pause_bot: 'No pude apagar el Empleado IA',
  take_chat: 'No pude tomar el chat',
  release_chat: 'No pude soltar el chat',
  assign_escalation: 'No pude asignar la escalación',
  resolve_escalation: 'No pude resolver la escalación',
  create_appointment: 'No se agendó la cita',
  reschedule_appointment: 'No se movió la cita',
  cancel_appointment: 'No se canceló la cita',
  confirm_appointment: 'No se confirmó la cita',
  set_lead_status: 'No cambié el estado del cliente',
  assign_lead: 'No cambié el asesor del cliente',
  add_lead_note: 'No se guardó la nota',
  edit_owner: 'No se guardaron los datos del propietario',
  send_image_to_team: 'No se envió la imagen',
}

/** Falla de una acción confirmada → código en el monitor + línea clara para la persona. */
export async function failLine(ctx: ActionCtx, kind: string, err: unknown): Promise<string> {
  const failure = describeError(err)
  const text = await reportFailure(
    ctx.deps,
    ctx.scope.auth.tenant.id,
    failure,
    { action: kind, stage: 'execute' },
    err,
  )
  const label = LABEL[kind as CopilotActionKind | 'resume_bot'] ?? 'No se pudo'
  return failure.code === 'unexpected' ? text : `${label}: ${text}`
}
