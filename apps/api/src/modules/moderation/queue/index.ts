/*
 * Consola de moderación de la plataforma. Todo como sistema
 * (`app_admin`): la plataforma ve todas las inmobiliarias. Nada espera su aprobación: aquí llegan
 * las ALERTAS del filtro automático y la plataforma decide. Cada decisión queda en `audit_log`
 * (actor `platform`, con el tenant afectado) mediante `audit` (lo provee la consola).
 *
 *  - Propiedad: marcar sus alertas como revisadas, ocultarla a mano (sale del portal, del
 *    catálogo, del sitemap, de Wasi y del asistente; la inmobiliaria ve el motivo) o volver a
 *    mostrarla.
 *  - Foto/video: marcar la alerta revisada (si el filtro la ocultó, se confirma y se borra el
 *    original), ocultarla a mano o volver a mostrarla (se procesa de nuevo sin clasificar).
 *  - `alertCount`: alertas sin revisar (contador del menú).
 */

export type { DecisionActor, QueueDeps } from './common'
export { alertCount, decideMedia, listMedia, mediaPreview, moderationOverview } from './media'
export { decideProperty, getProperty, listProperties } from './properties'
