import {
  LEAD_DATA_AUTHORIZATION_MESSAGE,
  type LeadCreateInput,
  type LeadDetail,
  type LeadPreferences,
  leadCreateSchema,
  phoneE164Schema,
} from '@inmobiliaria/contracts'
import { z } from 'zod'

function budgetInOrder(v: { preferences: LeadPreferences }, ctx: z.RefinementCtx) {
  const { budget_min: min, budget_max: max } = v.preferences
  if (min !== undefined && max !== undefined && min > max) {
    ctx.addIssue({
      code: 'custom',
      message: 'El presupuesto mínimo no puede superar al máximo',
      path: ['preferences', 'budget_max'],
    })
  }
}

/**
 * Esquema del formulario de lead: el de contracts + presupuesto mínimo ≤ máximo
 * (la API lo acepta, pero un rango invertido no tiene sentido para el bot). Al CREAR exige la
 * declaración de autorización del titular; al editar no se vuelve a pedir.
 */
const leadFormBase = leadCreateSchema.omit({ dataAuthorization: true })

// Al editar, el teléfono puede quedar vacío si el lead no lo tiene (Instagram/Messenger o
// WhatsApp con el número oculto). Vacío = no se cambia (la API no permite borrar un teléfono).
export const leadEditFormSchema = leadFormBase
  .extend({ phone: z.union([phoneE164Schema, z.literal('')]) })
  .superRefine(budgetInOrder)
// La casilla se valida en el refinamiento para mostrar TODOS los errores a la vez.
export const leadFormSchema = leadFormBase
  .extend({ dataAuthorization: z.boolean().optional() })
  .superRefine((v, ctx) => {
    budgetInOrder(v, ctx)
    if (v.dataAuthorization !== true) {
      ctx.addIssue({
        code: 'custom',
        message: LEAD_DATA_AUTHORIZATION_MESSAGE,
        path: ['dataAuthorization'],
      })
    }
  })

export type LeadFormInput = z.input<typeof leadFormSchema>
export type LeadFormOutput = Omit<LeadCreateInput, 'dataAuthorization'> & {
  dataAuthorization?: boolean
}

export const emptyLeadForm = (): LeadFormInput => ({
  phone: '',
  name: '',
  email: '',
  status: 'new',
  score: 0,
  source: 'manual',
  assignedTo: null,
  notes: '',
  tags: [],
  preferences: {},
  dataAuthorization: false,
})

export function leadToForm(lead: LeadDetail): LeadFormInput {
  return {
    phone: lead.phone ?? '',
    name: lead.name ?? '',
    email: lead.email ?? '',
    status: lead.status,
    score: lead.score,
    source: lead.source,
    assignedTo: lead.assignedTo,
    notes: lead.notes ?? '',
    tags: lead.tags,
    preferences: lead.preferences,
  }
}

const KEYS = [
  'phone',
  'name',
  'email',
  'status',
  'score',
  'source',
  'assignedTo',
  'notes',
  'tags',
  'preferences',
] as const

/** JSON con claves ordenadas (el orden de las claves de `preferences` no importa). */
function stable(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  )
}

/** Solo los campos que cambiaron respecto al lead guardado (PATCH parcial). */
export function changedFields(lead: LeadDetail, values: LeadFormOutput): Partial<LeadFormOutput> {
  const current: Record<(typeof KEYS)[number], unknown> = {
    phone: lead.phone ?? '',
    name: lead.name,
    email: lead.email,
    status: lead.status,
    score: lead.score,
    source: lead.source,
    assignedTo: lead.assignedTo,
    notes: lead.notes,
    tags: lead.tags,
    preferences: lead.preferences,
  }
  const out: Record<string, unknown> = {}
  for (const key of KEYS) {
    if (key === 'phone' && !values.phone) continue
    const next = values[key] ?? null
    if (stable(next) !== stable(current[key] ?? null)) out[key] = next
  }
  return out as Partial<LeadFormOutput>
}
