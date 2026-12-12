import { inArray } from 'drizzle-orm'
import { properties } from '../../../db/schema'
import { formatValue, type PropertyRow } from '../format'
import type { ActionCtx, Prepared } from './types'

/*
 * (, gemini-3.5-flash-lite): «cámbiale el precio al de 3 habitaciones a 400
 * millones» (hay 4 de 3 habitaciones) → el modelo eligió UNO al azar y propuso el cambio. El SÍ lo
 * frenaba, pero un resumen sobre el apartamento equivocado no debe salir nunca. RED EN EL SERVIDOR,
 * sin depender del modelo: un cambio sobre un apartamento EXISTENTE solo se propone si la persona lo
 * nombró en este turno o en su hilo reciente (`ctx.said`: el mensaje, el citado, el historial que ve
 * la IA y la propuesta pendiente). «Nombrarlo» = su número (204, «el 4o6» = 406, o el del código
 * HZ-204) o una palabra propia del título que no comparte con otro (p. ej. «Penthouse»). Si no, se
 * pregunta cuál con opciones NUMERADAS y la elección vuelve por el mecanismo de opciones
 * (`property_id`, que solo pone el servidor).
 */

const MAX_OPTIONS = 8
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Palabras de un título que no distinguen un apartamento de otro. */
const GENERIC = new Set([
  'apartamento',
  'apto',
  'casa',
  'local',
  'oficina',
  'bodega',
  'lote',
  'torre',
  'edificio',
  'conjunto',
  'bloque',
  'interior',
  'piso',
  'para',
  'venta',
  'arriendo',
  'con',
])

export const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    // «4o6», «1O1» → 406, 101 (la o pegada entre dígitos es un cero mal escrito).
    .replace(/(?<=\d)o(?=\d)/g, '0')

const numbersOf = (s: string) => new Set(fold(s).match(/\d{2,5}/g) ?? [])
const wordsOf = (s: string) =>
  new Set((fold(s).match(/[a-zñ]{4,}/g) ?? []).filter((w) => !GENERIC.has(w)))

type Row = Pick<PropertyRow, 'id' | 'title' | 'propertyCode' | 'bedrooms' | 'price' | 'status'>

/** ¿El texto nombra este apartamento (y no deja dudas con otro)? */
export function namesProperty(said: string, p: Row, all: Row[]): boolean {
  const text = fold(said)
  const nums = new Set(text.match(/\d{2,5}/g) ?? [])
  const own = numbersOf(`${p.title} ${p.propertyCode ?? ''}`)
  if ([...own].some((n) => nums.has(n))) return true
  const words = new Set(text.match(/[a-zñ]{4,}/g) ?? [])
  const hits = [...wordsOf(p.title)].filter((w) => words.has(w))
  if (!hits.length) return false
  // Las palabras que dijo deben ser de ESTE y de ningún otro («molino» = el 305 y el 406: no basta).
  return !all.some((o) => o.id !== p.id && hits.every((w) => wordsOf(o.title).has(w)))
}

const label = (p: Row) =>
  [
    p.title,
    p.bedrooms ? `${p.bedrooms} hab.` : null,
    p.price ? formatValue('price', Number(p.price)) : null,
  ]
    .filter(Boolean)
    .join(' · ')

/**
 * null = se puede proponer. Si no, la pregunta «¿A cuál?» con opciones numeradas (las que encajan
 * con el número de habitaciones que dijo, si lo dijo; si no, todas las de la lista).
 */
export async function propertyGuard(
  ctx: ActionCtx,
  p: Row,
  action: string,
  params: Record<string, unknown>,
): Promise<Prepared | null> {
  if (ctx.said === undefined) return null
  if (typeof params.property_id === 'string' && UUID.test(params.property_id)) return null
  const ids = [...ctx.refs.P.values()]
  if (ids.length <= 1) return null
  const rows: Row[] = await ctx.scope.db.read((tx) =>
    tx
      .select({
        id: properties.id,
        title: properties.title,
        propertyCode: properties.propertyCode,
        bedrooms: properties.bedrooms,
        price: properties.price,
        status: properties.status,
      })
      .from(properties)
      .where(inArray(properties.id, ids)),
  )
  if (namesProperty(ctx.said, p, rows)) return null
  const order = new Map(ids.map((id, i) => [id, i]))
  const beds = /(\d)\s*(?:hab|alcob|cuartos?|habitaci)/i.exec(fold(ctx.said))?.[1]
  const fit = rows.filter((r) => !beds || r.bedrooms === Number(beds))
  const options = (fit.length ? fit : rows)
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    .slice(0, MAX_OPTIONS)
  return {
    ok: false,
    code: 'validation',
    reply: [
      '¿A cuál apartamento? No me dijiste cuál:',
      ...options.map((o, i) => `${i + 1}) ${label(o)}`),
      'Respóndeme con el número.',
    ].join('\n'),
    choice: {
      action,
      params,
      options: options.map((o) => ({ id: o.id, label: label(o) })),
      param: 'property_id',
    },
  }
}
