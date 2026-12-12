import type { z } from 'zod'

/*
 * Ayudantes de las pruebas de conformidad de contratos (/v1, /public y /platform): qué campos
 * trae una respuesta que su esquema no declara (Zod los descartaría en silencio) y el resumen de
 * los errores de validación.
 */

/** Claves presentes en `raw` que el esquema descartó (no declaradas en el contrato). */
export function undeclaredKeys(raw: unknown, parsed: unknown, path = 'data'): string[] {
  if (Array.isArray(raw) && Array.isArray(parsed)) {
    const out: string[] = []
    raw.forEach((v, i) => {
      out.push(...undeclaredKeys(v, parsed[i], `${path}[${i}]`))
    })
    // Basta con un ejemplo por lista.
    return [...new Set(out.map((p) => p.replace(/\[\d+\]/g, '[]')))]
  }
  if (raw && typeof raw === 'object' && parsed && typeof parsed === 'object') {
    const out: string[] = []
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!(k in (parsed as Record<string, unknown>))) out.push(`${path}.${k}`)
      else out.push(...undeclaredKeys(v, (parsed as Record<string, unknown>)[k], `${path}.${k}`))
    }
    return out
  }
  return []
}

/** Primeros errores de validación, legibles. */
export function issuesOf(error: z.ZodError): string {
  return error.issues
    .slice(0, 4)
    .map((i) => `${i.path.join('.') || '(raíz)'}: ${i.message}`)
    .join('; ')
}
