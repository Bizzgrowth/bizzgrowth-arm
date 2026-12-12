import type { LeadSource, LeadStatus } from '@inmobiliaria/contracts'
import { leadPropertyViews, leads } from '../../schema'
import type { SeedCtx } from '../context'
import type { SeedProperty } from '../data'
import { baseProperties } from './catalog'
import { FIRST_NAMES, LAST_NAMES, MOBILE_PREFIXES } from './names'
import { createRng, type Rng } from './rng'

const DAY = 86_400_000
export const DEMO_WEEKS = 12

export interface DemoLead {
  index: number
  id: string
  name: string
  phone: string
  email: string | null
  status: LeadStatus
  score: number
  source: LeadSource
  createdAt: Date
  lastContactAt: Date
  assignedTo: string | null
  /** Índice (en `t.properties`) de la propiedad que le interesa. */
  propertyIndex: number
  preferences: Record<string, unknown>
  tags: string[]
  notes: string | null
  summary: string
  /** Otras propiedades que vio (índices). */
  viewedIndexes: number[]
}

const SCORE_RANGE: Record<LeadStatus, [number, number]> = {
  new: [5, 35],
  qualified: [40, 65],
  contacted: [35, 60],
  interested: [55, 80],
  negotiating: [70, 92],
  won: [85, 100],
  lost: [10, 45],
}

const LOST_NOTES = [
  'Compró con otra inmobiliaria.',
  'Se salió del presupuesto.',
  'Ya no busca por ahora.',
  'No respondió después de varios intentos.',
  'Eligió un inmueble en otra zona.',
]

/** Estado según la antigüedad (0 = reciente, 1 = más antiguo): lo viejo ya se cerró. */
function pickStatus(rng: Rng, age: number): LeadStatus {
  return rng.weighted<LeadStatus>([
    ['new', 38 * (1 - age) + 3],
    ['qualified', 26],
    ['contacted', 16],
    ['interested', 12],
    ['negotiating', 7],
    ['won', 2 + 9 * age],
    ['lost', 3 + 11 * age],
  ])
}

const roundTo = (n: number, step: number) => Math.ceil(n / step) * step

function preferencesFor(rng: Rng, p: SeedProperty, city: string): Record<string, unknown> {
  const rent = p.operationType === 'rent'
  const max = roundTo(p.price * (1 + rng.next() * 0.2), rent ? 50_000 : 5_000_000)
  const sized = p.propertyType !== 'land' && p.propertyType !== 'office'
  return {
    operation_type: p.operationType,
    property_type: [p.propertyType],
    city,
    zones: [p.zone],
    budget_min: roundTo(max * 0.65, rent ? 50_000 : 5_000_000),
    budget_max: max,
    ...(sized ? { bedrooms_min: Math.max(1, p.bedrooms - rng.int(0, 1)) } : {}),
    urgency: rng.weighted([
      ['low', 3],
      ['medium', 4],
      ['high', 2],
    ] as const),
  }
}

/** Pura y determinista: la misma inmobiliaria y base producen siempre los mismos leads. */
export function planDemoLeads(
  ctx: SeedCtx,
  refs: { agentId: string; adminId: string },
): DemoLead[] {
  const { t, base, id } = ctx
  const rng = createRng(`${t.key}:leads`)
  const scale = t.key === 'andina' ? 1 : 0.9
  const used = new Set<string>()
  const names = new Set<string>()
  const out: DemoLead[] = []
  const pool = baseProperties(t)
  const active = pool.map((p, i) => [p, i] as const).filter(([p]) => p.status === 'active')

  // Semana 0 = la más antigua; tendencia creciente con variación semanal.
  for (let w = 0; w < DEMO_WEEKS; w++) {
    const count = Math.max(3, Math.round((5 + 0.8 * w + rng.int(-2, 2)) * scale))
    const weeksAgo = DEMO_WEEKS - 1 - w
    for (let k = 0; k < count; k++) {
      const index = out.length
      const daysAgo = Math.max(0.1, weeksAgo * 7 + rng.next() * 7)
      const createdAt = new Date(base - daysAgo * DAY)
      const age = Math.min(1, daysAgo / (DEMO_WEEKS * 7))
      const status = pickStatus(rng, age)
      const source = rng.weighted<LeadSource>([
        ['whatsapp', 50],
        ['web', 28],
        ['referral', 12],
        ['manual', 10],
      ])
      let name = ''
      do {
        name = `${rng.pick(FIRST_NAMES)} ${rng.pick(LAST_NAMES)}${rng.chance(0.4) ? ` ${rng.pick(LAST_NAMES)}` : ''}`
      } while (names.has(name))
      names.add(name)
      let phone = ''
      do {
        phone = `+57${rng.pick(MOBILE_PREFIXES)}${String(rng.int(1_000_000, 9_999_999))}`
      } while (used.has(phone))
      used.add(phone)
      const picked = rng.chance(0.85)
        ? rng.pick(active)
        : rng.pick(pool.map((p, i) => [p, i] as const))
      const [prop, propertyIndex] = picked
      const [lo, hi] = SCORE_RANGE[status]
      const closed = status === 'won' || status === 'lost'
      const contactedAt =
        status === 'new'
          ? createdAt
          : new Date(
              createdAt.getTime() + rng.next() * (base - createdAt.getTime()) * (closed ? 0.6 : 1),
            )
      const slug = name
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z]+/g, '.')
      const viewed = new Set<number>([propertyIndex])
      for (let v = rng.int(0, 2); v > 0; v--) viewed.add(rng.int(0, pool.length - 1))
      out.push({
        index,
        id: id(`demo:lead:${index}`),
        name,
        phone,
        email: rng.chance(0.6) ? `${slug}${rng.int(1, 99)}@correo.test` : null,
        status,
        score: rng.int(lo, hi),
        source,
        createdAt,
        lastContactAt: contactedAt,
        assignedTo:
          status === 'new' && source === 'web' && rng.chance(0.4)
            ? null
            : rng.chance(0.65)
              ? refs.agentId
              : refs.adminId,
        propertyIndex,
        preferences: preferencesFor(rng, prop, t.city),
        tags:
          source === 'whatsapp'
            ? ['bot']
            : source === 'web'
              ? ['portal']
              : source === 'referral'
                ? ['referido']
                : [],
        notes: status === 'lost' ? rng.pick(LOST_NOTES) : null,
        summary: `Interesado en ${prop.operationType === 'rent' ? 'arrendar' : 'comprar'} ${prop.propertyType === 'apartment' ? 'un apartamento' : prop.propertyType === 'house' ? 'una casa' : 'un inmueble'} en ${prop.zone}.`,
        viewedIndexes: [...viewed],
      })
    }
  }
  return out
}

export async function insertDemoLeads(ctx: SeedCtx, plan: DemoLead[], propertyIds: string[]) {
  const { tx, tenantId, id } = ctx
  const CHUNK = 50
  for (let i = 0; i < plan.length; i += CHUNK) {
    const part = plan.slice(i, i + CHUNK)
    await tx
      .insert(leads)
      .values(
        part.map((l) => ({
          id: l.id,
          tenantId,
          phone: l.phone,
          name: l.name,
          // datos de ejemplo como si el cliente hubiera dado su nombre.
          nameSource: l.name ? 'client' : null,
          email: l.email,
          status: l.status,
          score: l.score,
          source: l.source,
          preferences: l.preferences,
          assignedTo: l.assignedTo,
          tags: l.tags,
          notes: l.notes,
          lastContactAt: l.lastContactAt,
          conversationSummary: l.summary,
          createdAt: l.createdAt,
          updatedAt: l.lastContactAt,
        })),
      )
      .onConflictDoNothing()
  }
  const views = plan.flatMap((l) =>
    l.viewedIndexes.flatMap((pi, j) => {
      const propertyId = propertyIds[pi]
      if (!propertyId) return []
      return [
        {
          id: id(`demo:view:${l.index}:${pi}`),
          tenantId,
          leadId: l.id,
          propertyId,
          source: j === 0 && l.source === 'whatsapp' ? 'bot' : 'manual',
          viewedAt: new Date(Math.min(ctx.base, l.createdAt.getTime() + (j + 1) * 3_600_000)),
        },
      ]
    }),
  )
  for (let i = 0; i < views.length; i += CHUNK) {
    await tx
      .insert(leadPropertyViews)
      .values(views.slice(i, i + CHUNK))
      .onConflictDoNothing()
  }
}
