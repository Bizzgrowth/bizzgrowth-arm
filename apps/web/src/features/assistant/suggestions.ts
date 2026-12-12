/**
 * Preguntas sugeridas según la página en la que está el usuario (solo atajos de texto: el
 * asistente las responde igual que cualquier pregunta escrita).
 */

export const DEFAULT_SUGGESTIONS = [
  '¿Cuántos leads nuevos llegaron esta semana?',
  'Citas confirmadas para mañana',
  'Valor total del portafolio en venta',
  'Propiedades activas por barrio',
] as const

const BY_SECTION: { prefix: string; context: string; items: readonly string[] }[] = [
  {
    prefix: '/leads',
    context: 'Leads',
    items: [
      '¿Cuántos leads nuevos llegaron esta semana?',
      'Leads por origen en los últimos 30 días',
      'Leads calificados sin cita agendada',
      'Leads por estado',
    ],
  },
  {
    prefix: '/appointments',
    context: 'Citas',
    items: [
      'Citas confirmadas para mañana',
      'Citas de esta semana por asesor',
      '¿Cuántas citas no asistieron este mes?',
      'Próximas 5 citas',
    ],
  },
  {
    prefix: '/properties',
    context: 'Propiedades',
    items: [
      'Propiedades activas por barrio',
      'Valor total del portafolio en venta',
      'Propiedades en arriendo por ciudad',
      'Propiedades publicadas este mes',
    ],
  },
  {
    prefix: '/escalations',
    context: 'Escalaciones',
    items: [
      'Escalaciones abiertas por prioridad',
      'Escalaciones creadas esta semana',
      'Escalaciones resueltas este mes por categoría',
      '¿Cuál es la escalación abierta más antigua?',
    ],
  },
  {
    prefix: '/owners',
    context: 'Propietarios',
    items: [
      'Propietarios con más propiedades activas',
      '¿Cuántos propietarios nuevos hay este mes?',
      'Propiedades por propietario',
      'Propietarios sin propiedades activas',
    ],
  },
]

/** Sugerencias de la sección actual (o las generales) y el nombre de la sección, si aplica. */
export function suggestionsFor(pathname: string): { items: readonly string[]; context?: string } {
  const section = BY_SECTION.find(
    (s) => pathname === s.prefix || pathname.startsWith(`${s.prefix}/`),
  )
  return section
    ? { items: section.items, context: section.context }
    : { items: DEFAULT_SUGGESTIONS }
}
