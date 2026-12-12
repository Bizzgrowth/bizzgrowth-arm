import { SEED_TENANTS, type SeedTenant } from '../data'
import { ANDINA_EXTRA_OWNERS, ANDINA_EXTRA_PROPERTIES } from './extra-andina'
import { CARIBE_EXTRA_OWNERS, CARIBE_EXTRA_PROPERTIES } from './extra-caribe'

const EXTRA: Record<string, Pick<SeedTenant, 'owners' | 'properties'>> = {
  andina: { owners: ANDINA_EXTRA_OWNERS, properties: ANDINA_EXTRA_PROPERTIES },
  caribe: { owners: CARIBE_EXTRA_OWNERS, properties: CARIBE_EXTRA_PROPERTIES },
}

/** La inmobiliaria con 3 propietarios y 6 propiedades más (códigos PROP-00016 en adelante). */
export function withDemoCatalog(t: SeedTenant): SeedTenant {
  const extra = EXTRA[t.key]
  if (!extra) return t
  return {
    ...t,
    owners: [...t.owners, ...extra.owners],
    properties: [...t.properties, ...extra.properties],
  }
}

/** Propiedades base (sin las extra): los leads demo se reparten solo entre ellas (estable). */
export function baseProperties(t: SeedTenant) {
  return SEED_TENANTS.find((s) => s.key === t.key)?.properties ?? t.properties
}
