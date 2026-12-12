/*
 * OJO: este módulo trae tailwind-merge (~8,5 KB gzip). No importarlo desde lo que corre en
 * el ARRANQUE del panel (guardas, `head`/`beforeLoad`/`validateSearch` de las rutas, `main.tsx`):
 * ahí se usan módulos sueltos como `safe-redirect.ts` y `slug.ts` (presupuesto en bundle-budget.ts).
 */
import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** Une clases condicionales y resuelve conflictos de Tailwind. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Iniciales (máx. 2, solo letras) de un nombre: "Ana María Gómez" → "AM". Sin letras (p. ej. un
 * número) → vacío. Única implementación del panel (antes había tres que pintaban «?» o «#»).
 */
export function initials(name: string | null | undefined): string {
  return (name ?? '')
    .replace(/[^\p{L}\s]/gu, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('')
}

/**
 * Avatar sin foto de un CONTACTO (lead, chat, escalación): iniciales del nombre o del @usuario;
 * si no hay letras, los 2 últimos dígitos del número (también el enmascarado de solo lectura).
 * Vacío = sin datos (la UI pinta una silueta). Nunca «?» ni «#».
 */
export function contactInitials(c: {
  name?: string | null
  handle?: string | null
  phone?: string | null
}): string {
  const letters = initials(c.name) || initials(c.handle)
  if (letters) return letters
  const digits = (c.phone ?? c.name ?? '').replace(/\D/g, '')
  return digits.length >= 2 ? digits.slice(-2) : ''
}

/** Normaliza texto para búsquedas: minúsculas y sin tildes. */
export function normalizeText(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}
