// Fachada de las citas del bot: `store.ts` (consulta y transiciones), `create.ts` (creación con
// validación de cupo), `attendance.ts` (respuesta SÍ/NO del cliente), `notices.ts`
// (notificaciones) y `reminder-view.ts` (plan de recordatorios de una cita). Las reglas de negocio están en la cabecera de cada archivo.
export * from './attendance'
export * from './confirm-notice'
export * from './create'
export * from './decline-notice'
export * from './notices'
export * from './reminder-view'
export * from './store'
