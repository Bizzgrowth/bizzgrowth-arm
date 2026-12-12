/*
 * Aparte de `utils.ts` a propósito: lo usan los guardas de sesión, que van en el ARRANQUE del
 * panel; desde `utils.ts` arrastraban `cn()` con tailwind-merge (~8,5 KB gzip) al presupuesto
 * inicial aunque el arranque no lo use.
 */

/** Solo acepta rutas internas relativas ("/x"), nunca "//dominio" ni URLs absolutas. */
export function safeRedirect(target: unknown): string | undefined {
  if (typeof target !== 'string') return undefined
  if (!target.startsWith('/') || target.startsWith('//') || target.startsWith('/\\'))
    return undefined
  return target
}
