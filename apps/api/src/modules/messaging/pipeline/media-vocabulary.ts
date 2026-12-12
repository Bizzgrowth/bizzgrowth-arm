import { and, count, desc, eq, isNotNull, ne } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { properties } from '../../../db/schema'

/*
 * Vocabulario de la transcripción de notas de voz tomado de los DATOS de la inmobiliaria:
 * las ciudades y los barrios/zonas de su inventario activo (los más frecuentes primero). Así
 * «Laureles», «Envigado» o «Chapinero» se escriben bien sin dejar nada fijo de una ciudad. Va al
 * `initial_prompt` de la transcripción propia (y como pista a Gemini/OpenAI). Solo nombres de
 * lugares: nunca datos de personas ni del inmueble.
 */

const MAX_CITIES = 12
const MAX_ZONES = 28
const MAX_CHARS = 60

const clean = (v: string | null) => (v ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS)

export async function transcriptionVocabulary(tx: Tx, tenantId: string): Promise<string[]> {
  const active = and(eq(properties.tenantId, tenantId), eq(properties.status, 'active'))
  const cities = await tx
    .select({ name: properties.city, n: count() })
    .from(properties)
    .where(and(active, ne(properties.city, '')))
    .groupBy(properties.city)
    .orderBy(desc(count()))
    .limit(MAX_CITIES)
  const zones = await tx
    .select({ name: properties.zone, n: count() })
    .from(properties)
    .where(and(active, isNotNull(properties.zone), ne(properties.zone, '')))
    .groupBy(properties.zone)
    .orderBy(desc(count()))
    .limit(MAX_ZONES)
  const seen = new Set<string>()
  const out: string[] = []
  for (const row of [...cities, ...zones]) {
    const name = clean(row.name)
    const key = name.toLocaleLowerCase('es')
    if (name && !seen.has(key)) {
      seen.add(key)
      out.push(name)
    }
  }
  return out
}
