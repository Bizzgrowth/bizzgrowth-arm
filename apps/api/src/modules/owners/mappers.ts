import {
  type AvailabilitySlotRow,
  CONTACT_PREFERENCES,
  type ContactPhone,
  DAY_LABELS,
  normalizePhone,
  type OperationType,
  type Owner,
  type OwnerDetail,
  type OwnerListItem,
  type PropertyStatus,
} from '@inmobiliaria/contracts'
import type { OwnerRow, SlotRow } from './repo'

type ContactPreference = (typeof CONTACT_PREFERENCES)[number]

const isPreference = (v: string): v is ContactPreference =>
  (CONTACT_PREFERENCES as readonly string[]).includes(v)

/** `HH:MM:SS` (columna time) → `HH:MM`. */
export const hhmm = (t: string) => t.slice(0, 5)

/** Teléfonos adicionales guardados (O-2): tolera datos viejos, siempre `{label, phone}` E.164. */
export function readContactPhones(raw: unknown): ContactPhone[] {
  if (!Array.isArray(raw)) return []
  const out: ContactPhone[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const { label, phone } = item as { label?: unknown; phone?: unknown }
    if (typeof phone !== 'string') continue
    out.push({
      label: typeof label === 'string' && label.trim() ? label.trim() : 'Otro',
      phone: normalizePhone(phone) ?? phone,
    })
  }
  return out
}

export function toOwner(r: OwnerRow): Owner {
  return {
    id: r.id,
    tenantId: r.tenantId,
    name: r.name,
    phone: r.phone,
    email: r.email,
    contactPhones: readContactPhones(r.contactPhones),
    contactPreference: r.contactPreference.filter(isPreference),
    availabilityNotes: r.availabilityNotes,
    requiresVisitApproval: r.requiresVisitApproval,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }
}

export const toListItem = (r: OwnerRow & { propertyCount: number }): OwnerListItem => ({
  ...toOwner(r),
  propertyCount: r.propertyCount,
})

export const toSlot = (s: SlotRow): AvailabilitySlotRow => ({
  id: s.id,
  dayOfWeek: s.dayOfWeek,
  startTime: hhmm(s.startTime),
  endTime: hhmm(s.endTime),
  isActive: s.isActive,
})

export const toAvailableSlot = (s: SlotRow) => ({
  day: DAY_LABELS[s.dayOfWeek] ?? String(s.dayOfWeek),
  dayOfWeek: s.dayOfWeek,
  start: hhmm(s.startTime),
  end: hhmm(s.endTime),
})

export function toDetail(
  r: OwnerRow,
  slots: SlotRow[],
  props: {
    id: string
    propertyCode: string | null
    title: string
    status: string
    operationType: string
    price: string
  }[],
): OwnerDetail {
  return {
    ...toOwner(r),
    availability: slots.map(toSlot),
    properties: props.map((p) => ({
      id: p.id,
      propertyCode: p.propertyCode,
      title: p.title,
      status: p.status as PropertyStatus,
      operationType: p.operationType as OperationType,
      price: Number(p.price),
    })),
  }
}
