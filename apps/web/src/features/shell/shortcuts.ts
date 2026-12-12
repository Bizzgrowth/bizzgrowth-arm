/** Atajos de teclado globales de la app (se listan en el diálogo "Atajos de teclado"). */

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent)

/** Tecla modificadora principal según el sistema. */
export const MOD_KEY = isMac ? '⌘' : 'Ctrl'

/** ¿El evento viene de un campo donde el usuario escribe? (no se interceptan atajos simples). */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

export interface ShortcutDef {
  keys: string[]
  label: string
  /** Las teclas son alternativas (← / →), no una combinación (⌘ + K). */
  alternatives?: boolean
}

export const SHORTCUT_GROUPS: { title: string; items: ShortcutDef[] }[] = [
  {
    title: 'General',
    items: [
      { keys: [MOD_KEY, 'K'], label: 'Buscar módulos y acciones' },
      { keys: [MOD_KEY, 'B'], label: 'Contraer o expandir el menú lateral' },
      { keys: [MOD_KEY, 'J'], label: 'Abrir o cerrar el asistente IA' },
      { keys: ['?'], label: 'Ver los atajos de teclado' },
      { keys: ['Esc'], label: 'Cerrar menús, diálogos y visores' },
    ],
  },
  {
    title: 'Paleta de comandos',
    items: [
      { keys: ['↑', '↓'], label: 'Moverse entre resultados', alternatives: true },
      { keys: ['↵'], label: 'Abrir el resultado elegido' },
    ],
  },
  {
    title: 'Visor de fotos',
    items: [
      { keys: ['←', '→'], label: 'Foto anterior / siguiente', alternatives: true },
      { keys: ['Inicio', 'Fin'], label: 'Primera / última foto', alternatives: true },
    ],
  },
]
