/*
 * Citas PASADAS que siguen abiertas (agendada y confirmada) en Caribe Hogar, para el aviso
 * «… sin resultado» de la lista de citas. El seed de desarrollo
 * solo tiene pasadas ya cerradas y la API no deja crear citas en el pasado, así que se insertan
 * aquí (solo en la base efímera del stack E2E). Ids fijos: idempotente.
 */
import { asc, eq } from 'drizzle-orm'
import type { Db } from '../../api/src/db/client'
import { appointments, leads, tenants } from '../../api/src/db/schema'
import { withSystem } from '../../api/src/db/tenant'
import { PAST_OPEN_APPOINTMENTS } from './appointments-data'

export async function seedPastOpenAppointments(db: Db) {
  await withSystem(db, async (tx) => {
    const [tenant] = await tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.slug, PAST_OPEN_APPOINTMENTS.tenantSlug))
      .limit(1)
    if (!tenant) throw new Error(`sin la inmobiliaria ${PAST_OPEN_APPOINTMENTS.tenantSlug}`)
    const [lead] = await tx
      .select({ id: leads.id })
      .from(leads)
      .where(eq(leads.tenantId, tenant.id))
      .orderBy(asc(leads.createdAt))
      .limit(1)
    if (!lead) throw new Error('sin clientes en Caribe Hogar')
    for (const a of PAST_OPEN_APPOINTMENTS.items) {
      const at = new Date(Date.now() - a.daysAgo * 86_400_000)
      at.setUTCHours(15, 0, 0, 0) // 10:00 en Bogotá
      await tx
        .insert(appointments)
        .values({
          id: a.id,
          tenantId: tenant.id,
          leadId: lead.id,
          scheduledAt: at,
          durationMinutes: 60,
          status: a.status,
          notes: 'Visita pasada sin resultado (E2E)',
          reminder24hSent: true,
          reminder1hSent: true,
        })
        .onConflictDoNothing()
    }
  })
  console.log('[e2e] citas pasadas sin resultado en Caribe Hogar: 2')
}
