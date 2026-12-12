/*
 * Aparte de `utils.ts` a propósito: la usa el `head` de `p/$slug`, que se evalúa en el ARRANQUE
 * del panel; desde `utils.ts` arrastraba `cn()` con tailwind-merge al presupuesto inicial.
 */

/** Convierte un slug en un título legible: "inmobiliaria-sol" → "Inmobiliaria Sol". */
export function slugToTitle(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}
