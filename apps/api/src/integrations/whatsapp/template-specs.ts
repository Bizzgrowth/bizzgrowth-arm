import {
  COLD_FOLLOWUP_OPTIONS,
  WHATSAPP_TEMPLATE_CATALOG,
  type WhatsappTemplateName,
} from '@inmobiliaria/contracts'

/*
 * Especificación de las plantillas que se crean en Meta (CANALES-Y-BANDEJA.md §4.3): las 8
 * heredadas (mismo NOMBRE y mismo ORDEN de variables que `templates.ts`) + `retomar_conversacion`
 * (reapertura de un asesor fuera de 24 h, la envía la bandeja). Categoría UTILITY: avisos
 * transaccionales atados a una consulta o cita del cliente. `seguimiento_cliente` (el
 * seguimiento en frío fuera de 24 h por la API oficial) es MARKETING: Meta reclasifica o rechaza un
 * seguimiento comercial marcado como UTILITY. Lleva la salida explícita («Ya no busco» = baja).
 * "Crear las que faltan" (`POST /{waba}/message_templates`) usa esto; Meta las revisa y su estado
 * se ve en el panel (webhook `message_template_status_update` y "Actualizar").
 */

export const REOPEN_TEMPLATE_NAME = 'retomar_conversacion'
export const FOLLOWUP_TEMPLATE_NAME = 'seguimiento_cliente'
export type MetaTemplateName =
  | WhatsappTemplateName
  | typeof REOPEN_TEMPLATE_NAME
  | typeof FOLLOWUP_TEMPLATE_NAME

export interface TemplateSpec {
  name: MetaTemplateName
  category: 'UTILITY' | 'MARKETING'
  body: string
  /** Ejemplo de cada variable (Meta lo exige para revisar). */
  example: string[]
  quickReplies?: string[]
}

const v = (n: number) => `{{${n}}}`

const BODIES: Record<WhatsappTemplateName, string> = {
  cita_agendada: `Nueva cita agendada. Cliente: ${v(1)} (${v(2)}). Propiedad: ${v(3)}. Fecha: ${v(4)}. Notas: ${v(5)}.`,
  cita_visita_propietario: `Solicitud de visita a tu propiedad ${v(1)} (${v(2)}) el ${v(3)}. Cliente: ${v(4)} (${v(5)}). Notas: ${v(6)}. ¿Confirmas la visita?`,
  cita_cancelada: `La cita de ${v(3)} (${v(4)}) para ${v(1)} el ${v(2)} fue cancelada. Motivo: ${v(5)}.`,
  escalacion_humano: `Un cliente necesita un asesor. Cliente: ${v(1)} (${v(2)}). Motivo: ${v(3)}. Prioridad: ${v(4)}.`,
  escalacion_propiedad: `Reporte de un inquilino. ${v(1)} (${v(2)}) reporta en ${v(3)}: ${v(4)}. Prioridad: ${v(5)}.`,
  consulta_disponibilidad: `${v(1)} pregunta si ${v(2)} sigue disponible para el ${v(3)}. Por favor confírmalo.`,
  // las horas antes las configura cada inmobiliaria: el texto dice la fecha, no «mañana».
  recordatorio_24h: `Hola ${v(1)}, te recordamos la visita a ${v(2)} el ${v(3)} en ${v(4)}.`,
  recordatorio_1h: `Hola ${v(1)}, tu visita a ${v(2)} es en unas horas (${v(3)}) en ${v(4)}.`,
  recordatorio_24h_confirmar: `Hola ${v(1)}, te recordamos tu visita a ${v(2)} el ${v(3)} en ${v(4)}. ¿Confirmas tu asistencia?`,
  cita_cambio: `Hola ${v(1)}, hay una novedad en tu visita a ${v(2)}: ${v(3)}. Fecha: ${v(4)}. Si tienes dudas, responde este mensaje.`,
}

const EXAMPLES: Record<string, string> = {
  cliente: 'Laura Gómez',
  teléfono: '+573001234567',
  propiedad: 'Apartamento en El Poblado',
  fecha: 'martes 3 de marzo, 10:00 a. m.',
  notas: 'Sin notas',
  dirección: 'Calle 10 # 43-20',
  motivo: 'Pidió hablar con un asesor',
  prioridad: 'NORMAL',
  inquilino: 'Carlos Ruiz',
  problema: 'Fuga de agua en la cocina',
  cambio: 'quedó reprogramada',
}

export const META_TEMPLATE_SPECS: readonly TemplateSpec[] = [
  ...(Object.keys(BODIES) as WhatsappTemplateName[]).map((name) => {
    const cat = WHATSAPP_TEMPLATE_CATALOG[name]
    return {
      name,
      category: 'UTILITY' as const,
      body: BODIES[name],
      example: cat.params.map((p) => EXAMPLES[p] ?? p),
      ...(cat.buttons.length ? { quickReplies: cat.buttons } : {}),
    }
  }),
  {
    name: REOPEN_TEMPLATE_NAME,
    category: 'UTILITY',
    body: `Hola ${v(1)}, te escribe ${v(2)} de ${v(3)} sobre tu consulta. ¿Quieres que sigamos con la información que pediste?`,
    example: ['Laura', 'Andrés', 'Bizzgrowth ARM'],
  },
  {
    // {{1}} nombre del cliente · {{2}} Empleado IA · {{3}} inmobiliaria. Sin precios ni
    // promesas, sin pedir datos; la salida va en el texto y en el botón.
    name: FOLLOWUP_TEMPLATE_NAME,
    category: 'MARKETING',
    body: `Hola ${v(1)}, soy ${v(2)} de ${v(3)}. ¿Sigues buscando inmueble? Tengo opciones que pueden interesarte; respóndeme y te cuento. Si ya no buscas, pulsa «${COLD_FOLLOWUP_OPTIONS.stop}» y no te escribiremos más.`,
    example: ['Laura', 'Sofía', 'Inmobiliaria Andina'],
    quickReplies: [COLD_FOLLOWUP_OPTIONS.yes, COLD_FOLLOWUP_OPTIONS.stop],
  },
]

/** Texto de una plantilla con sus variables (lo que ve el cliente; queda en la Bandeja). */
export function renderTemplateBody(name: MetaTemplateName, params: readonly string[]): string {
  const spec = META_TEMPLATE_SPECS.find((s) => s.name === name)
  if (!spec) return params.join(' ')
  return spec.body.replace(/\{\{(\d+)\}\}/g, (_, n: string) => params[Number(n) - 1] || '-')
}

/** Cuerpo de `POST /{waba}/message_templates` para una especificación. */
export function metaTemplatePayload(spec: TemplateSpec, language: string) {
  return {
    name: spec.name,
    category: spec.category,
    language,
    components: [
      { type: 'BODY', text: spec.body, example: { body_text: [spec.example] } },
      ...(spec.quickReplies
        ? [
            {
              type: 'BUTTONS',
              buttons: spec.quickReplies.map((text) => ({ type: 'QUICK_REPLY', text })),
            },
          ]
        : []),
    ],
  }
}
