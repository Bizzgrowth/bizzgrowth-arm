import { createLucideIcon } from 'lucide-react'

/**
 * Ícono ÚNICO del Empleado IA: una persona con auriculares y un destello. El Empleado IA
 * es un asesor, no un robot: no se usa `Bot`/`BotOff` de lucide en ninguna pantalla. Es un
 * `LucideIcon` (mismas props: `className`, `size`, `strokeWidth`…), así sirve donde se espera uno.
 */
export const EmployeeIaIcon = createLucideIcon('EmployeeIa', [
  ['circle', { cx: '10', cy: '8', r: '3.2', key: 'head' }],
  ['path', { d: 'M3.5 20c.4-3.6 3.1-5.6 6.5-5.6s6.1 2 6.5 5.6', key: 'body' }],
  ['path', { d: 'M5.6 8.6V7.5a4.4 4.4 0 0 1 8.8 0v1.1', key: 'band' }],
  ['path', { d: 'M18.5 3.2v3.6M16.7 5h3.6', key: 'spark' }],
])

/** Variante «en pausa»: el mismo asesor tachado. */
export const EmployeeIaPausedIcon = createLucideIcon('EmployeeIaPaused', [
  ['circle', { cx: '10', cy: '8', r: '3.2', key: 'head' }],
  ['path', { d: 'M3.5 20c.4-3.6 3.1-5.6 6.5-5.6s6.1 2 6.5 5.6', key: 'body' }],
  ['path', { d: 'M5.6 8.6V7.5a4.4 4.4 0 0 1 8.8 0v1.1', key: 'band' }],
  ['path', { d: 'm3 3 18 18', key: 'slash' }],
])
