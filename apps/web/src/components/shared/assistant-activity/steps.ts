import type { AssistantStep } from '@inmobiliaria/contracts'

/*
 * Palabras del Empleado IA: lo que está haciendo AHORA («buscando propiedades…», en el
 * indicador en vivo) y lo que HIZO (en la traza plegada). Un solo lugar para la Bandeja y el chat
 * de prueba del módulo.
 */

export const STEP_LIVE: Record<AssistantStep, string> = {
  search_properties: 'buscando propiedades',
  check_agenda: 'revisando la agenda',
  book_appointment: 'agendando la cita',
  update_appointment: 'actualizando la cita',
  escalate: 'escalando a un asesor',
  read_history: 'revisando la conversación',
  save_lead: 'anotando los datos del cliente',
  tenant_info: 'consultando la información de la inmobiliaria',
  prepare_media: 'preparando fotos y videos',
}

export const STEP_DONE: Record<AssistantStep, string> = {
  search_properties: 'Buscó propiedades',
  check_agenda: 'Revisó la agenda',
  book_appointment: 'Agendó la cita',
  update_appointment: 'Actualizó la cita',
  escalate: 'Escaló a un asesor',
  read_history: 'Revisó la conversación',
  save_lead: 'Anotó datos del cliente',
  tenant_info: 'Consultó la información de la inmobiliaria',
  prepare_media: 'Preparó fotos o videos',
}

export type AssistantActivity = { state: 'thinking' | 'composing'; step?: AssistantStep }

/** «pensando», «buscando propiedades», «escribiendo» (sin puntos). */
export function activityVerb(a: AssistantActivity): string {
  if (a.state === 'composing') return 'escribiendo'
  return a.step ? STEP_LIVE[a.step] : 'pensando'
}

/** Paso de la traza: el del paso o, si la herramienta es nueva, su nombre legible. */
export function stepDoneLabel(step: AssistantStep | null, tool: string): string {
  if (step) return STEP_DONE[step]
  const name = tool.replaceAll('_', ' ').trim()
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : 'Herramienta'
}

/** 6200 → «6 s»; 900 → «0,9 s»; 75000 → «1 min 15 s». */
export function formatThinkingTime(ms: number): string {
  if (ms < 1000) return `${(Math.max(ms, 0) / 1000).toFixed(1).replace('.', ',')} s`
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} s`
  const rest = s % 60
  return rest ? `${Math.floor(s / 60)} min ${rest} s` : `${Math.floor(s / 60)} min`
}
