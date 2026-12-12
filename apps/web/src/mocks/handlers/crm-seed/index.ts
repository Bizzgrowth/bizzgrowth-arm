/*
 * Datos de demostración (Colombia) compartidos por los mocks de propiedades, propietarios,
 * leads y citas. Estado en memoria: se reinicia al recargar la página. Los ids son UUID v4
 * válidos (los contratos los validan) y las fechas son relativas a "ahora".
 *
 * `mockId()` es un contador global: los módulos deben evaluarse en el orden equipo →
 * propietarios → propiedades → leads → citas para conservar los mismos ids deterministas. Ese
 * orden lo fijan las importaciones entre ellos (cada uno importa al anterior; `owners.ts`
 * importa `team.ts` solo por eso), no el orden de estas reexportaciones (Biome las ordena).
 */

export { type AppointmentRow, appointments } from './appointments'
export {
  bogotaAt,
  compare,
  errorJson,
  iso,
  mockId,
  normalize,
  notFound,
  nowIso,
  okJson,
  paginate,
  TENANT_ID,
} from './core'
export {
  type ConversationRow,
  conversations,
  type LeadRow,
  leads,
  messages,
  type PropertyViewRow,
  propertyViews,
} from './leads'
export { type OwnerRow, ownerRef, owners } from './owners'
export { type PropertyRow, properties } from './properties'
export { currentMemberId, team, userRef } from './team'
