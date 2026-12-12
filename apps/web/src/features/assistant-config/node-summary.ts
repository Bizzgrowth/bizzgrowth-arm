import type { AssistantConfig, AssistantEdge, AssistantNodeId } from '@inmobiliaria/contracts'
import { optionLabel } from './copy'

/*
 * Resumen de una línea de cada nodo y etiqueta de cada conexión, GENERADOS de los parámetros
 * (ASISTENTE-CONFIGURABLE.md §5.1 y §6): lo usan el lienzo, la lista móvil y los `aria-label`.
 * Funciones puras (sin React ni el lienzo): entran en el chunk de la página, no en el del lienzo.
 */

const list = (items: string[], max = 3) =>
  items.length <= max
    ? items.join(', ')
    : `${items.slice(0, max).join(', ')} y ${items.length - max} más`

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function nodeSummary(config: AssistantConfig, id: AssistantNodeId): string {
  const n = config.nodes
  switch (id) {
    case 'welcome': {
      const name = n.welcome.assistant_name
        ? `Se presenta como «${n.welcome.assistant_name}»`
        : 'Nombre por defecto'
      return n.welcome.mention_catalog ? `${name} · ofrece el catálogo` : name
    }
    case 'hours':
      return `Fuera de horario: ${optionLabel('after_hours_mode', n.hours.after_hours_mode).toLowerCase()}`
    case 'qualification': {
      const q = n.qualification.questions.map(
        (x) => `${optionLabel('field', x.field).toLowerCase()}${x.required ? '*' : ''}`,
      )
      return q.length ? `Pregunta: ${list(q)}` : 'Sin preguntas fijas'
    }
    case 'search':
      return `Hasta ${plural(n.search.max_properties, 'propiedad', 'propiedades')}${n.search.auto_album ? ' · álbum de fotos' : ''}`
    case 'scheduling':
      return `Visitas de ${n.scheduling.duration_minutes} min · ${plural(n.scheduling.slots_to_offer, 'horario', 'horarios')} · ${n.scheduling.min_notice_hours} h de anticipación${n.scheduling.auto_confirm ? ' · se confirman solas' : ''}`
    case 'reminders': {
      const r = n.reminders
      const parts = [
        r.first_reminder &&
          `${r.first_reminder_hours} h antes${r.ask_confirmation ? ' con SÍ/NO' : ''}`,
        r.final_reminder &&
          `final ${r.final_reminder_hours} h antes${!r.first_reminder && r.ask_confirmation ? ' con SÍ/NO' : ''}`,
      ].filter((p): p is string => Boolean(p))
      return parts.length ? parts.join(' · ') : 'Sin recordatorios al cliente'
    }
    case 'escalation':
      return `${plural(n.escalation.reasons.length, 'motivo', 'motivos')}${n.escalation.pause_bot ? ' · pausa el Empleado IA' : ''}`
    case 'knowledge':
      return `Precisión ${optionLabel('precision', n.knowledge.precision).toLowerCase()} · ${plural(n.knowledge.top_k, 'fragmento', 'fragmentos')}`
    case 'memory':
      return n.memory.depth === 'wide'
        ? 'Amplia: últimos 60 mensajes'
        : 'Normal: últimos 40 mensajes'
    case 'rules': {
      const parts = [
        n.rules.never_say.length > 0 &&
          plural(n.rules.never_say.length, 'frase prohibida', 'frases prohibidas'),
        n.rules.out_of_scope.length > 0 &&
          plural(n.rules.out_of_scope.length, 'tema fuera', 'temas fuera'),
        n.rules.extra_instructions.trim() && 'con instrucciones propias',
      ].filter((p): p is string => Boolean(p))
      return parts.length ? parts.join(' · ') : 'Solo las garantías fijas'
    }
    case 'style':
      return [
        optionLabel('address_as', n.style.address_as),
        `${optionLabel('emojis', n.style.emojis).toLowerCase()} emojis`,
        `respuestas ${optionLabel('length', n.style.length).toLowerCase()}`,
      ].join(' · ')
  }
}

/** ¿El nodo está encendido? (los obligatorios siempre lo están). */
export const isNodeOn = (config: AssistantConfig, id: AssistantNodeId) =>
  config.nodes[id].enabled !== false

/**
 * Etiqueta de una conexión (de los parámetros del nodo que la gobierna) o null si no lleva
 * texto (las transversales de Conocimiento, Memoria y Escalación: serían ruido).
 */
export function edgeLabel(config: AssistantConfig, edge: AssistantEdge): string | null {
  const n = config.nodes
  switch (edge.id) {
    case 'welcome->qualification':
      return 'Tras presentarse'
    case 'qualification->search': {
      const req = n.qualification.questions.filter((q) => q.required)
      if (!n.qualification.enabled) return 'Calificación apagada'
      return req.length
        ? `Busca cuando conoce: ${list(
            req.map((q) => optionLabel('field', q.field).toLowerCase()),
            2,
          )}`
        : 'Busca de inmediato'
    }
    case 'welcome->search':
      return n.qualification.enabled ? null : 'Va directo a buscar'
    case 'search->scheduling':
      return n.scheduling.enabled ? 'Cuando muestra interés' : 'Agenda apagada: anota y escala'
    case 'scheduling->reminders':
      return 'Al quedar la cita'
    case 'hours->escalation':
      return n.hours.after_hours_mode === 'answer_and_escalate_now' ? 'Escala de inmediato' : null
    case 'search->escalation':
      return n.search.no_results === 'escalate' ? 'Sin resultados' : null
    default:
      return null
  }
}
