import { maskPhone, ownerCreateSchema } from '@inmobiliaria/contracts'
import { asc, eq, or, sql } from 'drizzle-orm'
import { owners } from '../../../db/schema'
import { digits } from '../../../integrations/whatsapp/phone'
import { bold, propertyName } from '../format'
import { loadProperty, NEW_PROPERTY } from './property'
import { propertyGuard } from './property-guard'
import { type ActionCtx, type ActionDef, type Prepared, refuse, str } from './types'

/*
 * PROPIETARIO de un apartamento. La ambigüedad la decide el SERVIDOR (no la IA): busca entre
 * los propietarios de ESTA inmobiliaria (RLS de la sesión del copiloto) por celular o por nombre:
 *   - 0 → «no lo encontré»: con nombre y celular válidos propone crearlo (validación del panel);
 *         sin ellos, los pide;
 *   - 1 → propone asignarlo;
 *   - varios → los lista numerados y la persona elige con el número en el mismo hilo
 *     (`choice`, confirm.ts), que vuelve aquí con `owner_id`.
 */

const MAX_OPTIONS = 8

export type OwnerHit = { id: string; name: string; phone: string }

export async function searchOwners(
  ctx: ActionCtx,
  name: string,
  phone: string,
): Promise<OwnerHit[]> {
  const d = digits(phone)
  const conds = [
    ...(d.length >= 7
      ? [sql`regexp_replace(${owners.phone}, '\\D', '', 'g') like ${`%${d}`}`]
      : []),
    ...(name.length >= 2 ? [sql`search_text like public.search_like_pattern(${name})`] : []),
  ]
  if (!conds.length) return []
  return ctx.scope.db.read((tx) =>
    tx
      .select({ id: owners.id, name: owners.name, phone: owners.phone })
      .from(owners)
      .where(or(...conds))
      .orderBy(asc(owners.name))
      .limit(MAX_OPTIONS + 1),
  )
}

export async function ownerById(ctx: ActionCtx, id: unknown): Promise<OwnerHit | null> {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return null
  const [row] = await ctx.scope.db.read((tx) =>
    tx
      .select({ id: owners.id, name: owners.name, phone: owners.phone })
      .from(owners)
      .where(eq(owners.id, id)),
  )
  return row ?? null
}

export const setOwner: ActionDef = {
  kind: 'set_owner',
  description:
    'Asignar el propietario de un apartamento. Pasa lo que dijo la persona (owner_name y/o owner_phone): el sistema lo busca y, si hay varios, pregunta cuál. Si es uno nuevo, pon además new_owner con name, phone E.164 y email opcional.',
  params:
    '{"property": "P1" | "NEW", "owner_name": "Carlos", "owner_phone": null, "new_owner": {"name": "…", "phone": "+57…", "email": null} | null}',
  async prepare(ctx, params): Promise<Prepared> {
    const isNew = params.property === NEW_PROPERTY
    const p = isNew ? null : await loadProperty(ctx, params.property, params.property_id)
    if (!isNew && !p) return refuse('¿De cuál apartamento me hablas? No lo encontré.', 'not_found')
    const ask = p && (await propertyGuard(ctx, p, 'set_owner', params))
    if (ask) return ask
    const where = p ? propertyName(p) : 'la publicación nueva'
    const assign = (o: OwnerHit): Prepared => ({
      ok: true,
      op: {
        kind: 'set_owner',
        payload: {
          propertyId: p?.id ?? NEW_PROPERTY,
          ownerId: o.id,
          ownerName: o.name,
          newOwner: null,
        },
        summary: [`👤 Propietario de ${where}: ${bold(o.name)} (${maskPhone(o.phone)})`],
      },
    })
    // Elegido por número en el hilo (o referencia del contexto): se verifica con la RLS.
    const chosen =
      (await ownerById(ctx, params.owner_id)) ??
      (typeof params.owner === 'string' && ctx.refs.O.get(params.owner)
        ? await ownerById(ctx, ctx.refs.O.get(params.owner)?.id)
        : null)
    if (chosen) return assign(chosen)

    const fresh = ownerCreateSchema.safeParse(params.new_owner ?? {})
    const name = str(params.owner_name, 120) || (fresh.success ? fresh.data.name : '')
    const phone = str(params.owner_phone, 40) || (fresh.success ? fresh.data.phone : '')
    const hits = await searchOwners(ctx, name, phone)
    if (hits.length === 1 && hits[0]) return assign(hits[0])
    if (hits.length > 1) {
      const list = hits.slice(0, MAX_OPTIONS)
      const more = hits.length > MAX_OPTIONS ? ' (y más: dime también el celular)' : ''
      return {
        ok: false,
        code: 'validation',
        reply: [
          `Hay ${hits.length > MAX_OPTIONS ? `más de ${MAX_OPTIONS}` : list.length} propietarios que coinciden${more}:`,
          ...list.map((o, i) => `${i + 1}) ${o.name} (${maskPhone(o.phone)})`),
          '¿Cuál? Respóndeme con el número.',
        ].join('\n'),
        choice: {
          action: 'set_owner',
          params,
          options: list.map((o) => ({ id: o.id, label: o.name })),
          param: 'owner_id',
        },
      }
    }
    const who = name || 'ese propietario'
    if (!fresh.success) {
      return refuse(
        `No encontré a ${who} entre tus propietarios. ¿Lo creo? Pásame su nombre completo y su celular.`,
        'not_found',
      )
    }
    return {
      ok: true,
      op: {
        kind: 'set_owner',
        payload: {
          propertyId: p?.id ?? NEW_PROPERTY,
          ownerId: null,
          ownerName: fresh.data.name,
          newOwner: {
            name: fresh.data.name,
            phone: fresh.data.phone,
            email: fresh.data.email ?? null,
          },
        },
        summary: [
          // Auditoría A3: se muestra COMPLETO lo que se guardará (quien pide tiene nivel de cambios).
          `👤 No encontré a ${fresh.data.name} entre tus propietarios: lo creo con estos datos y lo asigno a ${where}`,
          `• Nombre: ${fresh.data.name}`,
          `• Celular: ${fresh.data.phone}`,
          `• Correo: ${fresh.data.email ?? '(sin correo)'}`,
        ],
      },
    }
  },
  execute: async () => '',
}
