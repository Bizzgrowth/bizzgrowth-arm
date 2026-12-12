import {
  COPILOT_PROPERTY_FIELDS,
  type CopilotPropertyField,
  canChangePropertyStatus,
  isCopilotPropertyField,
  PROPERTY_STATUS_LABELS,
  type PropertyStatus,
  propertyCreateSchema,
  propertyUpdateSchema,
} from '@inmobiliaria/contracts'
import type { z } from 'zod'
import * as repo from '../../properties/repo'
import {
  bold,
  currentValue,
  diffLines,
  formatValue,
  newFichaLines,
  type PropertyRow,
  propertyName,
} from '../format'
import { propertyGuard } from './property-guard'
import { type ActionCtx, type ActionDef, type Prepared, refuse } from './types'

/*
 * crear y editar publicaciones y asignar su propietario (preparación: validan con los MISMOS
 * esquemas del panel y arman el resumen). La ejecución agrupada (todo lo de un apartamento en UNA
 * llamada a `updateProperty`, fotos después) vive en `property-exec.ts`.
 */

export const NEW_PROPERTY = 'NEW'

/** Mensajes de Zod → «Campo: motivo» legible (con la etiqueta del formulario). */
function issuesText(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((i) => {
      const key = String(i.path[0] ?? '')
      const label = COPILOT_PROPERTY_FIELDS[key as CopilotPropertyField] ?? key
      return label ? `${label}: ${i.message}` : i.message
    })
    .join('\n')
}

/** Separa lo que se puede cambiar por WhatsApp de lo que no (fotos, propietario por id…). */
function splitFields(raw: unknown): { kept: Record<string, unknown>; rejected: string[] } {
  const kept: Record<string, unknown> = {}
  const rejected: string[] = []
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      if (isCopilotPropertyField(k)) kept[k] = v
      else rejected.push(k)
    }
  }
  return { kept, rejected }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Apartamento del pedido: la referencia P1… o, el `property_id` de la opción que la persona
 * eligió por número (lo pone SOLO el servidor; se vuelve a leer con la RLS de la inmobiliaria).
 */
export async function loadProperty(
  ctx: ActionCtx,
  ref: unknown,
  chosen?: unknown,
): Promise<PropertyRow | null> {
  const id =
    typeof chosen === 'string' && UUID.test(chosen)
      ? chosen
      : typeof ref === 'string'
        ? ctx.refs.P.get(ref)
        : undefined
  if (!id) return null
  return ctx.scope.db.read((tx) => repo.findById(tx, id))
}

const PLATFORM = 'Eso se cambia en la plataforma (fotos y videos tienen su propio pedido por aquí).'

export const editProperty: ActionDef = {
  kind: 'edit_property',
  description:
    'Cambiar cualquier dato de un apartamento existente (los de «Campos editables»). Fotos, propietario y estado van con sus acciones o claves.',
  params: '{"property": "P1", "changes": {"bedrooms": 2, "price": 445000000, …}}',
  async prepare(ctx, params): Promise<Prepared> {
    const p = await loadProperty(ctx, params.property, params.property_id)
    if (!p) return refuse('¿De cuál apartamento me hablas? No lo encontré.', 'not_found')
    const ask = await propertyGuard(ctx, p, 'edit_property', params)
    if (ask) return ask
    const { kept, rejected } = splitFields(params.changes)
    if (!Object.keys(kept).length)
      return rejected.length ? refuse(PLATFORM, 'not_supported') : refuse('No vi qué cambiar.')
    const parsed = propertyUpdateSchema.safeParse(kept)
    if (!parsed.success) return refuse(`No puedo guardar eso:\n${issuesText(parsed.error)}`)
    const changes = Object.fromEntries(
      Object.entries(parsed.data).filter(
        ([k, v]) =>
          JSON.stringify(currentValue(p, k as CopilotPropertyField)) !== JSON.stringify(v),
      ),
    )
    if (!Object.keys(changes).length) {
      // (B11): con el valor actual, para que se vea por qué no hay nada que cambiar.
      const now = Object.keys(parsed.data)
        .map((k) => {
          const f = k as CopilotPropertyField
          return `${COPILOT_PROPERTY_FIELDS[f] ?? f}: ${formatValue(f, currentValue(p, f))}`
        })
        .join(' · ')
      return {
        ok: false,
        reply: `${propertyName(p)} ya tiene esos datos (${now}): no hay nada que cambiar.`,
        code: 'validation',
        noChange: true,
      }
    }
    const to = changes.status as PropertyStatus | undefined
    if (to && !canChangePropertyStatus(p.status as PropertyStatus, to)) {
      return refuse(
        `Solo una propiedad activa se puede marcar como ${PROPERTY_STATUS_LABELS.reserved.toLowerCase()}.`,
        'conflict',
      )
    }
    return {
      ok: true,
      op: {
        kind: 'edit_property',
        payload: { propertyId: p.id, title: p.title, changes },
        summary: [`✏️ ${propertyName(p)}`, ...diffLines(p, changes)],
      },
    }
  },
  execute: async () => '',
}

const REQUIRED: Record<string, string> = {
  title: 'el título',
  propertyType: 'el tipo (apartamento, casa…)',
  operationType: 'si es venta o arriendo',
  price: 'el precio',
  city: 'la ciudad',
  state: 'el departamento',
}

export const createProperty: ActionDef = {
  kind: 'create_property',
  description:
    'Publicar un apartamento NUEVO con los datos dados (obligatorios: title, propertyType, operationType, price, city, state; si falta alguno, pregúntalo antes). Las fotos van con add_photos y property "NEW".',
  params:
    '{"fields": {"title": "Apto 502", "propertyType": "apartment", "operationType": "sale", "price": 445000000, "city": "Chía", "state": "Cundinamarca", "bedrooms": 3, …}}',
  async prepare(_ctx, params): Promise<Prepared> {
    const { kept } = splitFields(params.fields)
    const missing = Object.keys(REQUIRED).filter(
      (k) => kept[k] === undefined || kept[k] === null || kept[k] === '',
    )
    if (missing.length) {
      return refuse(
        `Para publicarlo me falta ${missing.map((k) => REQUIRED[k]).join(', ')}. ¿Me lo pasas?`,
      )
    }
    const parsed = propertyCreateSchema.safeParse(kept)
    if (!parsed.success) return refuse(`No puedo publicarlo así:\n${issuesText(parsed.error)}`)
    const status = parsed.data.status
    return {
      ok: true,
      op: {
        kind: 'create_property',
        payload: { fields: kept },
        summary: [
          `🆕 Publicación nueva: ${bold(parsed.data.title)}`,
          ...newFichaLines({ ...kept, title: undefined, status: undefined }),
          `• Estado al crearla: ${PROPERTY_STATUS_LABELS[status]}`,
        ],
      },
    }
  },
  execute: async () => '',
}
