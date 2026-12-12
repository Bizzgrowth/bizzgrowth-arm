import type { ImportEntity } from '@inmobiliaria/contracts'

/*
 * La URL del asistente de importación lleva QUÉ se importa (`entity`) y, una vez subido el
 * archivo, la importación en curso (`id`): recargar o volver atrás retoma el mismo paso.
 */

export interface ImportSearch {
  entity: ImportEntity
  id?: string
}

// Sin importar valores del paquete de contratos: el validador va en el bundle inicial.
const ENTITIES: readonly ImportEntity[] = ['properties', 'owners', 'leads']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function validateImportSearch(search: Record<string, unknown>): ImportSearch {
  const entity = ENTITIES.find((e) => e === search.entity) ?? 'properties'
  const id = typeof search.id === 'string' && UUID.test(search.id) ? search.id : undefined
  return id ? { entity, id } : { entity }
}

/** Textos por entidad (títulos y botones del asistente). */
export const ENTITY_COPY: Record<
  ImportEntity,
  { title: string; plural: string; listPath: '/properties' | '/owners' | '/leads'; noun: string }
> = {
  properties: {
    title: 'Importar propiedades',
    plural: 'propiedades',
    listPath: '/properties',
    noun: 'inmuebles',
  },
  owners: {
    title: 'Importar propietarios',
    plural: 'propietarios',
    listPath: '/owners',
    noun: 'propietarios',
  },
  leads: { title: 'Importar leads', plural: 'leads', listPath: '/leads', noun: 'clientes' },
}
