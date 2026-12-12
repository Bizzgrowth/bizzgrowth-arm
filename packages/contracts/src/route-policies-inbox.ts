import type { Permission } from './permissions'

/*
 * Políticas de las rutas de la Bandeja como WhatsApp (mensajes ricos y chat nuevo,
 * perfil, bloqueo y herramientas). Separadas de `route-policies.ts` por tamaño; se integran en
 * `API_ROUTE_POLICIES` (toda ruta declara su permiso o la API no arranca).
 */
export const INBOX_ROUTE_POLICIES: Readonly<Record<string, Permission>> = {
  // «Responder con IA» tras una falla del proveedor (vuelve a correr el turno).
  'POST /v1/conversations/:id/ai-reply': 'conversations:write',
  // respuesta sugerida por la IA (borrador para el asesor; nunca se envía sola).
  'POST /v1/conversations/:id/suggest-reply': 'conversations:write',
  // «No es spam» (reactiva al Empleado IA en ese chat; queda en la auditoría).
  'POST /v1/conversations/:id/not-spam': 'conversations:write',
  // Bandeja como WhatsApp Web (inbox-chat.ts / inbox-tools.ts).
  'POST /v1/inbox/new-chat/check': 'conversations:write',
  'POST /v1/inbox/new-chat': 'conversations:write',
  'GET /v1/inbox/:id/profile': 'conversations:read',
  // foto de perfil guardada (miniatura o grande). Sin datos de contacto (FIELD_POLICY) → 404.
  'GET /v1/inbox/:id/avatar': 'conversations:read',
  'GET /v1/inbox/:id/attachments': 'conversations:read',
  'GET /v1/inbox/:id/search': 'conversations:read',
  'GET /v1/inbox/blocked': 'conversations:read',
  'DELETE /v1/inbox/blocked/:id': 'conversations:write',
  'GET /v1/inbox/deleted': 'leads:delete',
  'GET /v1/inbox/labels': 'conversations:read',
  'POST /v1/inbox/labels': 'settings:manage',
  'PATCH /v1/inbox/labels/:id': 'settings:manage',
  'DELETE /v1/inbox/labels/:id': 'settings:manage',
  'GET /v1/inbox/quick-replies': 'conversations:write',
  'POST /v1/inbox/quick-replies': 'settings:manage',
  'PATCH /v1/inbox/quick-replies/:id': 'settings:manage',
  'DELETE /v1/inbox/quick-replies/:id': 'settings:manage',
  'GET /v1/inbox/settings': 'settings:read',
  'PATCH /v1/inbox/settings': 'settings:manage',
  'POST /v1/conversations/:id/pin': 'conversations:read',
  'POST /v1/conversations/:id/archive': 'conversations:read',
  'POST /v1/conversations/:id/unread': 'conversations:read',
  'PUT /v1/conversations/:id/labels': 'conversations:write',
  'POST /v1/conversations/:id/block': 'conversations:write',
  'DELETE /v1/conversations/:id/block': 'conversations:write',
  'DELETE /v1/conversations/:id': 'conversations:write',
  'POST /v1/conversations/:id/restore': 'leads:delete',
  // mensajes ricos (adjuntos, notas de voz, citas, reacciones, editar, eliminar, reenviar).
  // La estrella es personal (como marcar leído): también solo lectura. Ver lo eliminado y
  // restaurarlo: solo admin (`conversations:moderate`).
  'GET /v1/inbox/media-settings': 'conversations:read',
  'GET /v1/inbox/starred': 'conversations:read',
  'POST /v1/conversations/:id/attachments': 'conversations:write',
  'PATCH /v1/conversations/:id/messages/:messageId': 'conversations:write',
  'DELETE /v1/conversations/:id/messages/:messageId': 'conversations:write',
  'POST /v1/conversations/:id/messages/:messageId/restore': 'conversations:moderate',
  // el historial lo ve TODO el equipo (el contenido de lo eliminado según Configuración).
  'GET /v1/conversations/:id/messages/:messageId/revisions': 'conversations:read',
  'PUT /v1/conversations/:id/messages/:messageId/reaction': 'conversations:write',
  'PUT /v1/conversations/:id/messages/:messageId/star': 'conversations:read',
  'POST /v1/conversations/:id/messages/:messageId/forward': 'conversations:write',
  'GET /v1/conversations/:id/messages/:messageId/link-preview': 'conversations:read',
  // reintentar un mensaje no entregado y «escribiendo…» hacia el cliente.
  'POST /v1/conversations/:id/messages/:messageId/retry': 'conversations:write',
  'POST /v1/conversations/:id/typing': 'conversations:write',
  // grupos de WhatsApp en la Bandeja (la conversación del grupo; sin lead ni Empleado IA).
  // Leer y marcar leído como cualquier chat; responder va por `POST /v1/conversations/:id/messages`.
  'GET /v1/inbox/groups': 'conversations:read',
  'GET /v1/inbox/groups/:id': 'conversations:read',
  'POST /v1/inbox/groups/:id/read': 'conversations:read',
}
