/*
 * Catálogo FIJO de lo que un menú puede ofrecer: solo acciones que el Empleado IA de
 * clientes de verdad sabe hacer con sus herramientas (nada de opciones inventadas). La
 * inmobiliaria elige cuáles, en qué orden y con qué texto; la acción no se edita.
 */

export const MENU_ACTIONS = [
  'schedule_visit',
  'more_photos',
  'see_video',
  'property_details',
  'location',
  'other_properties',
  'catalog',
  'talk_to_advisor',
] as const
export type MenuAction = (typeof MENU_ACTIONS)[number]

/** Texto por defecto (≤ 20 caracteres: cabe en un botón) y qué hace el asistente al elegirla. */
export const MENU_ACTION_META: Readonly<
  Record<MenuAction, { title: string; label: string; does: string; tool: string }>
> = {
  schedule_visit: {
    title: 'Agendar visita',
    label: 'Agendar una visita',
    does: 'Consulta los cupos libres y agenda la visita.',
    tool: 'consultar_disponibilidad / solicitar_cita',
  },
  more_photos: {
    title: 'Ver más fotos',
    label: 'Ver más fotos',
    does: 'Envía el siguiente tramo de fotos elegidas del inmueble.',
    tool: 'enviar_media',
  },
  see_video: {
    title: 'Ver el video',
    label: 'Ver el video',
    does: 'Envía el video del inmueble (solo si tiene).',
    tool: 'enviar_media (video)',
  },
  property_details: {
    title: 'Más detalles',
    label: 'Más detalles del inmueble',
    does: 'Da la ficha completa: precio, administración, área, habitaciones.',
    tool: 'ver_propiedad',
  },
  location: {
    title: '¿Dónde queda?',
    label: 'Ubicación',
    does: 'Dice la zona o la dirección (si la inmobiliaria permite compartirla).',
    tool: 'ver_propiedad',
  },
  other_properties: {
    title: 'Ver otras opciones',
    label: 'Ver otros inmuebles',
    does: 'Busca otros inmuebles con lo que el cliente pidió.',
    tool: 'buscar_propiedades',
  },
  catalog: {
    title: 'Ver catálogo',
    label: 'Enlace al catálogo',
    does: 'Comparte el enlace del catálogo en línea.',
    tool: 'info_inmobiliaria',
  },
  talk_to_advisor: {
    title: 'Hablar con un asesor',
    label: 'Hablar con un asesor',
    does: 'Pasa la conversación a una persona del equipo.',
    tool: 'crear_escalacion',
  },
}

/**
 * Casos en que el Empleado IA puede ofrecer un menú:
 *  - `after_property`: tras presentar UN inmueble (opciones fijas de la inmobiliaria);
 *  - `after_listing`: tras un listado de varios («¿Cuál te interesa?»: los inmuebles listados);
 *  - `offer_slots`: al ofrecer horarios de visita (los cupos libres reales de la agenda);
 *  - `closing`: al cerrar una respuesta («¿Te ayudo con algo más?», opciones fijas).
 */
export const MENU_CASES = ['after_property', 'after_listing', 'offer_slots', 'closing'] as const
export type MenuCase = (typeof MENU_CASES)[number]
/** Casos con opciones fijas (las edita la inmobiliaria) frente a los que arma la conversación. */
export const STATIC_MENU_CASES = ['after_property', 'closing'] as const satisfies MenuCase[]
export type StaticMenuCase = (typeof STATIC_MENU_CASES)[number]
export const DYNAMIC_MENU_CASES = ['after_listing', 'offer_slots'] as const satisfies MenuCase[]
export type DynamicMenuCase = (typeof DYNAMIC_MENU_CASES)[number]

export const MENU_CASE_META: Readonly<
  Record<MenuCase, { title: string; description: string; tool: string }>
> = {
  after_property: {
    title: 'Después de mostrar un inmueble',
    description: 'Cuando presenta la ficha de un inmueble, ofrece qué hacer a continuación.',
    tool: 'despues_de_inmueble',
  },
  after_listing: {
    title: 'Después de un listado',
    description: 'Cuando lista varios inmuebles, cada uno es una opción para elegir.',
    tool: 'despues_de_listado',
  },
  offer_slots: {
    title: 'Al ofrecer horarios',
    description: 'Los cupos libres reales de la agenda, uno por opción.',
    tool: 'horarios',
  },
  closing: {
    title: 'Al final de una respuesta',
    description: '«¿Te ayudo con algo más?» con atajos a lo más pedido.',
    tool: 'cierre',
  },
}

/** Prefijo de los ids de opción (no choca con `confirm:…`, `appt_confirm:…` de las plantillas). */
export const MENU_OPTION_PREFIX = 'menu:'
export const menuActionId = (action: MenuAction) => `${MENU_OPTION_PREFIX}${action}`
export const menuSlotId = (iso: string) => `${MENU_OPTION_PREFIX}slot:${iso}`
export const menuPropertyId = (id: string) => `${MENU_OPTION_PREFIX}prop:${id}`
