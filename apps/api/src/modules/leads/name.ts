import type { LeadNameSource } from '@inmobiliaria/contracts'

/** orígenes del nombre que el asistente puede usar con el cliente. */
const FOR_ASSISTANT: readonly LeadNameSource[] = ['client', 'agent']

/**
 * nombre del cliente que recibe el ASISTENTE. Solo si lo dio el propio cliente o lo
 * escribió alguien del equipo (`name_source` `client` o `agent`). El del perfil de WhatsApp,
 * Instagram o Messenger (`profile`, que el equipo sí ve en el CRM) puede ser un apodo o algo
 * ofensivo y quedaría en evidencia al saludar. El filtro es SOLO de lo que va a la IA: el
 * nombre no participa en el reconocimiento del cliente ni en la unión de leads.
 */
export function assistantName(lead: {
  name: string | null
  nameSource?: string | null
}): string | null {
  const name = lead.name?.trim()
  const source = (lead.nameSource ?? null) as LeadNameSource | null
  return name && source && FOR_ASSISTANT.includes(source) ? name : null
}
