import { eq } from 'drizzle-orm'
import { properties, propertyMedia } from '../schema'
import { at, pad5, type SeedCtx } from './context'
import { SEED_LOCATIONS } from './coordinates'
import { SEED_TENANTS } from './data'
import { propertyImages } from './images'

/** Propiedades del tenant y la multimedia procesada de la primera. Devuelve sus ids. */
export async function seedCatalog(
  ctx: SeedCtx,
  refs: { agentId: string; adminId: string; ownerIds: string[] },
): Promise<string[]> {
  const { tx, t, id, tenantId, base } = ctx
  const { agentId, adminId, ownerIds } = refs
  // --- Propiedades (código explícito => idempotente y sin huecos en el contador) ---
  const propertyIds: string[] = []
  // Desplazamiento por tenant para que sus portadas no coincidan entre sí.
  const tenantOffset = SEED_TENANTS.findIndex((s) => s.key === t.key) * 2
  for (const [i, p] of t.properties.entries()) {
    const typeIndex = t.properties
      .slice(0, i)
      .filter((q) => q.propertyType === p.propertyType).length
    const pid = id(`property:${i + 1}`)
    propertyIds.push(pid)
    const isRent = p.operationType === 'rent'
    const loc = SEED_LOCATIONS[p.title]
    if (!loc) throw new Error(`Seed: falta la ubicación de «${p.title}» en coordinates.ts`)
    const viewCount = (i * 7) % 40
    // Con vistas siempre hay fecha de la última (antes quedaba "Sin vistas aún" con vistas > 0).
    const lastViewedAt = viewCount > 0 ? at(base, -(i % 6), -(i % 9)) : null
    const location = {
      latitude: String(loc.lat),
      longitude: String(loc.lng),
      locationPrecision: loc.precision,
      viewCount,
      lastViewedAt,
    }
    await tx
      .insert(properties)
      .values({
        id: pid,
        tenantId,
        propertyCode: `PROP-${pad5(i + 1)}`,
        title: p.title,
        description: p.description,
        propertyType: p.propertyType,
        operationType: p.operationType,
        isForSale: !isRent,
        isForRent: isRent,
        price: String(p.price),
        rentPrice: isRent ? String(p.price) : null,
        adminFee: p.adminFee === null ? null : String(p.adminFee),
        address: p.address,
        city: t.city,
        state: t.state,
        zone: p.zone,
        bedrooms: p.bedrooms,
        bathrooms: String(p.bathrooms),
        parkingSpots: p.parking,
        totalArea: String(p.area),
        builtArea: p.propertyType === 'land' ? null : String(p.area),
        stratum: p.stratum,
        amenities: p.amenities,
        images: propertyImages(p.propertyType, typeIndex + tenantOffset),
        status: p.status,
        isFeatured: p.featured,
        ...location,
        ownerId: ownerIds[p.ownerIndex % ownerIds.length] ?? null,
        contactForVisits: agentId,
        createdBy: adminId,
        createdAt: at(base, -60 + i * 3),
      })
      .onConflictDoUpdate({
        target: properties.id,
        set: { images: propertyImages(p.propertyType, typeIndex + tenantOffset), ...location },
      })
  }

  // --- Multimedia procesada: la portada de la primera propiedad (archivo del seed, `ready`) ---
  const [firstProperty] = await tx
    .select({ images: properties.images })
    .from(properties)
    .where(eq(properties.tenantId, tenantId))
    .orderBy(properties.propertyCode)
    .limit(1)
  const cover = firstProperty?.images[0]
  if (cover) {
    await tx
      .insert(propertyMedia)
      .values({
        id: id('media:cover'),
        tenantId,
        kind: 'image',
        status: 'ready',
        url: cover,
        storageKey: cover.replace(/^\/media\//, ''),
        mimeType: 'image/webp',
        sizeBytes: 0,
        progress: 100,
        createdBy: adminId,
        processedAt: at(base, -30),
      })
      .onConflictDoNothing()
  }
  return propertyIds
}
