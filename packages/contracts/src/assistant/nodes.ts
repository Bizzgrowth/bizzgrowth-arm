/*
 * Nodos del asistente configurable (docs/arquitectura/ASISTENTE-CONFIGURABLE.md §5).
 * Sin Zod: lo usan el lienzo (posiciones fijas, sin distribución automática) y la lista móvil.
 *
 * "El LLM decide; los nodos configuran": cada nodo aporta objetivos, conocimiento, herramientas y
 * límites al agente. Las conexiones son ORDEN SUGERIDO (no un árbol de estados) y no se editan
 * sueltas: se derivan de los parámetros del nodo de origen, así nadie deja un flujo roto.
 */

export const ASSISTANT_NODE_IDS = [
  'welcome',
  'hours',
  'qualification',
  'search',
  'scheduling',
  'reminders',
  'escalation',
  'knowledge',
  'memory',
  'rules',
  'style',
] as const
export type AssistantNodeId = (typeof ASSISTANT_NODE_IDS)[number]

/** Grupo visual: flujo (orden sugerido), transversal (aplica en cualquier paso) o marco (siempre). */
export type AssistantNodeGroup = 'flow' | 'transversal' | 'frame'

export interface AssistantNodeMeta {
  id: AssistantNodeId
  /** N1…N11 del diseño. */
  code: string
  title: string
  description: string
  /** Nombre del icono de lucide-react. */
  icon: string
  group: AssistantNodeGroup
  /** Posición fija en el lienzo (px a zoom 1). */
  position: { x: number; y: number }
  /** Obligatorio = no se puede apagar (su `enabled` es siempre `true`). */
  required: boolean
}

export const ASSISTANT_NODES: readonly AssistantNodeMeta[] = [
  {
    id: 'welcome',
    code: 'N1',
    title: 'Bienvenida y presentación',
    description: 'Cómo se presenta el Empleado IA en el primer contacto.',
    icon: 'hand',
    group: 'flow',
    position: { x: 0, y: 160 },
    required: true,
  },
  {
    id: 'hours',
    code: 'N2',
    title: 'Horario de atención',
    description: 'Qué promete fuera del horario del equipo.',
    icon: 'clock',
    group: 'transversal',
    position: { x: 0, y: 360 },
    required: true,
  },
  {
    id: 'qualification',
    code: 'N3',
    title: 'Calificación del cliente',
    description: 'Qué pregunta antes de buscar y qué es lo mínimo.',
    icon: 'list-checks',
    group: 'flow',
    position: { x: 280, y: 160 },
    required: false,
  },
  {
    id: 'search',
    code: 'N4',
    title: 'Búsqueda y presentación',
    description: 'Cuántas propiedades muestra y con qué datos.',
    icon: 'search',
    group: 'flow',
    position: { x: 560, y: 160 },
    required: true,
  },
  {
    id: 'scheduling',
    code: 'N5',
    title: 'Agendamiento de visitas',
    description: 'Duración, anticipación, datos requeridos, reprogramar y cancelar.',
    icon: 'calendar-plus',
    group: 'flow',
    position: { x: 840, y: 160 },
    required: false,
  },
  {
    id: 'reminders',
    code: 'N6',
    title: 'Recordatorios y confirmación',
    description: 'Recordatorios, confirmación SÍ/NO e inasistencias.',
    icon: 'bell-ring',
    group: 'flow',
    position: { x: 1120, y: 160 },
    required: false,
  },
  {
    id: 'escalation',
    code: 'N7',
    title: 'Escalación a un asesor',
    description: 'Cuándo pasa la conversación a una persona.',
    icon: 'user-round-check',
    group: 'transversal',
    position: { x: 700, y: 380 },
    required: true,
  },
  {
    id: 'knowledge',
    code: 'N8',
    title: 'Conocimiento',
    description: 'Cómo usa los documentos de la inmobiliaria para responder dudas.',
    icon: 'book-open',
    group: 'transversal',
    position: { x: 280, y: 380 },
    required: false,
  },
  {
    id: 'memory',
    code: 'N9',
    title: 'Memoria',
    description: 'Cuánto de la conversación recuerda para no repreguntar.',
    icon: 'brain',
    group: 'transversal',
    position: { x: 490, y: 380 },
    required: true,
  },
  {
    id: 'rules',
    code: 'N10',
    title: 'Reglas y límites',
    description: 'Lo que nunca dice, temas fuera de alcance e instrucciones adicionales.',
    icon: 'shield-check',
    group: 'frame',
    position: { x: 280, y: 0 },
    required: true,
  },
  {
    id: 'style',
    code: 'N11',
    title: 'Tono y estilo',
    description: 'Trato, emojis, largo de las respuestas y creatividad.',
    icon: 'message-circle-heart',
    group: 'frame',
    position: { x: 700, y: 0 },
    required: true,
  },
]

export const ASSISTANT_NODE_META: Readonly<Record<AssistantNodeId, AssistantNodeMeta>> =
  Object.fromEntries(ASSISTANT_NODES.map((n) => [n.id, n])) as Record<
    AssistantNodeId,
    AssistantNodeMeta
  >

/** Nodos que se pueden apagar (los demás llevan `enabled: true` fijo). */
export const ASSISTANT_OPTIONAL_NODES = ASSISTANT_NODES.filter((n) => !n.required).map((n) => n.id)

/**
 * Conexión del lienzo: `sequence` = orden sugerido (línea continua), `cross` = transversal
 * (punteada). `governedBy` = nodo cuyo panel se abre al hacer clic en la conexión (su etiqueta
 * se genera de los parámetros de ese nodo).
 */
export interface AssistantEdge {
  id: string
  source: AssistantNodeId
  target: AssistantNodeId
  kind: 'sequence' | 'cross'
  governedBy: AssistantNodeId
}

const edge = (
  source: AssistantNodeId,
  target: AssistantNodeId,
  kind: AssistantEdge['kind'],
  governedBy: AssistantNodeId = source,
): AssistantEdge => ({ id: `${source}->${target}`, source, target, kind, governedBy })

export const ASSISTANT_EDGES: readonly AssistantEdge[] = [
  edge('welcome', 'qualification', 'sequence'),
  edge('qualification', 'search', 'sequence'),
  edge('welcome', 'search', 'cross', 'qualification'),
  edge('search', 'scheduling', 'sequence'),
  edge('scheduling', 'reminders', 'sequence'),
  edge('hours', 'welcome', 'cross'),
  edge('hours', 'escalation', 'cross'),
  edge('qualification', 'escalation', 'cross', 'escalation'),
  edge('search', 'escalation', 'cross', 'escalation'),
  edge('scheduling', 'escalation', 'cross', 'escalation'),
  edge('reminders', 'escalation', 'cross', 'escalation'),
  edge('knowledge', 'qualification', 'cross'),
  edge('knowledge', 'search', 'cross'),
  edge('knowledge', 'scheduling', 'cross'),
  edge('memory', 'qualification', 'cross'),
  edge('memory', 'search', 'cross'),
  edge('memory', 'scheduling', 'cross'),
]
