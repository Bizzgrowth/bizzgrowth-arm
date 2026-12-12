import {
  type AssistantMenusConfig,
  type MenuCase,
  type MenuOption,
  menuActionId,
  menuPropertyId,
  menuSlotId,
  type OptionsMessage,
} from '@inmobiliaria/contracts'

/*
 * Datos de EJEMPLO para la vista previa de cada caso (inmuebles listados y cupos libres
 * de muestra) y el mensaje con opciones que saldría con la configuración en pantalla.
 */

const SAMPLE_REPLY: Record<MenuCase, string> = {
  after_property:
    'Te cuento del *Apartamento 302* en el Edificio Mirador del Parque: 3 habitaciones, 2 baños y 78 m² con vista a los cerros.',
  after_listing:
    'Encontré estos apartamentos en Chía que se ajustan a lo que buscas:\n1. Apartamento 302 · $ 320.000.000\n2. Apartamento 505 · $ 335.000.000\n3. Apartamento 510 · $ 340.000.000\n4. Apartamento 201 · $ 298.000.000',
  offer_slots: 'Tengo estos cupos libres para visitar el *Apartamento 302*:',
  closing: 'Listo, te envié la ficha completa del apartamento.',
}

const SAMPLE_PROPERTIES: MenuOption[] = [
  { id: 'p302', title: 'Apartamento 302', description: '$ 320.000.000 · 3 hab · 78 m²' },
  { id: 'p505', title: 'Apartamento 505', description: '$ 335.000.000 · 3 hab · 82 m²' },
  { id: 'p510', title: 'Apartamento 510', description: '$ 340.000.000 · 3 hab · 84 m²' },
  { id: 'p201', title: 'Apartamento 201', description: '$ 298.000.000 · 2 hab · 64 m²' },
  { id: 'p402', title: 'Apartamento 402', description: '$ 325.000.000 · 3 hab · 78 m²' },
  { id: 'p603', title: 'Penthouse 603', description: '$ 520.000.000 · 4 hab · 140 m²' },
]

const SAMPLE_SLOTS = [
  'Sáb 13 dic · 10:00 a. m.',
  'Sáb 13 dic · 11:30 a. m.',
  'Lun 15 dic · 3:00 p. m.',
  'Mar 16 dic · 9:00 a. m.',
  'Mar 16 dic · 4:30 p. m.',
  'Mié 17 dic · 10:00 a. m.',
]

/** Opciones del caso con la configuración actual (fijas) o con los datos de ejemplo. */
export function sampleOptions(cfg: AssistantMenusConfig, menuCase: MenuCase): MenuOption[] {
  const menu = cfg.menus[menuCase]
  if ('options' in menu) {
    return menu.options.map((o) => ({ id: menuActionId(o.action), title: o.title }))
  }
  const max = Math.max(1, Math.min(menu.max_options || 1, 10))
  if (menuCase === 'after_listing') {
    return SAMPLE_PROPERTIES.slice(0, Math.min(max, 4)).map((p) => ({
      ...p,
      id: menuPropertyId(p.id),
    }))
  }
  return SAMPLE_SLOTS.slice(0, max).map((s, i) => ({
    id: menuSlotId(`2026-12-1${3 + i}T10:00:00-05:00`),
    title: s,
  }))
}

/** El mensaje de ejemplo: respuesta del Empleado IA + introducción + opciones. */
export function sampleMessage(cfg: AssistantMenusConfig, menuCase: MenuCase): OptionsMessage {
  const intro = cfg.menus[menuCase].intro.trim()
  return {
    body: [SAMPLE_REPLY[menuCase], intro].filter(Boolean).join('\n\n'),
    options: sampleOptions(cfg, menuCase),
  }
}

/** El texto sin menú (caso o menús apagados: el Empleado IA responde solo con texto). */
export const sampleReply = (menuCase: MenuCase) => SAMPLE_REPLY[menuCase]
