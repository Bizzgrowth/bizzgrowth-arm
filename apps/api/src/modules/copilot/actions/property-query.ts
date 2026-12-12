import * as repo from '../../properties/repo'
import { formatValue, propertyName } from '../format'
import { fichaLinks, publicationLine } from '../links'
import type { QueryDef, QueryResult } from './types'

/*
 * (campaña «oye cuanto ta el 406 y q citas hay est semana» → solo salían las citas)
 * — DATOS CLAVE de un apartamento como CONSULTA (sin SÍ), para que un mensaje con varias preguntas
 * se conteste entero con una consulta por pregunta: el modelo dejaba el precio «en el texto» y a
 * veces lo omitía. El texto lo arma el SERVIDOR con la fila leída con la RLS de la inmobiliaria
 * (precio, estado, habitaciones, baños, área, zona y el enlace público si está publicado); la ficha
 * completa sigue siendo la intención `show_property`.
 */

const KEY_FIELDS = [
  'price',
  'rentPrice',
  'status',
  'bedrooms',
  'bathrooms',
  'totalArea',
  'parkingSpots',
  'zone',
] as const

export const propertyDetailsQuery: QueryDef = {
  kind: 'property_details',
  level: 'query',
  description:
    'Datos clave de UN apartamento (P1…): precio, estado, habitaciones, baños, área, parqueaderos, zona y el enlace de la publicación. Úsala para «¿cuánto está el 406?», «¿el 305 sigue disponible?» y siempre que esa pregunta venga junto con otra consulta en el mismo mensaje.',
  params: '{"property": "P1"}',
  async run(ctx, params): Promise<QueryResult> {
    const id = typeof params.property === 'string' ? ctx.refs.P.get(params.property) : undefined
    const p = id ? await ctx.scope.db.read((tx) => repo.findById(tx, id)) : null
    if (!p) {
      return {
        ok: false,
        reply: '¿De cuál apartamento me hablas? No lo encontré.',
        code: 'not_found',
      }
    }
    const row = p as unknown as Record<string, unknown>
    const parts = KEY_FIELDS.flatMap((f) => {
      const v = row[f]
      if (v === null || v === undefined || v === '') return []
      const value = ['price', 'rentPrice', 'totalArea'].includes(f) ? Number(v) : v
      if (f === 'bedrooms') return [`${value} hab.`]
      if (f === 'bathrooms') return [`${Number(value)} baños`]
      if (f === 'parkingSpots') return [`${value} parq.`]
      if (f === 'rentPrice') return [`arriendo ${formatValue(f, value)}`]
      return [formatValue(f, value)]
    })
    const link = publicationLine(await fichaLinks(ctx.deps, ctx.scope.auth.tenant.slug), p)
    return {
      ok: true,
      text: [`🏠 ${propertyName(p)}`, `• ${parts.join(' · ')}`, link].join('\n'),
      log: `(Le di los datos clave de ${p.title}.)`,
    }
  },
}
