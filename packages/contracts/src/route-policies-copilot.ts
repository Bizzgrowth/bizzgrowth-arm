import type { Permission, PlatformPermission } from './permissions'

/*
 * Políticas de las rutas del copiloto del equipo: la lista de personas autorizadas, sus
 * códigos de vinculación y los interruptores. Solo el administrador (`settings:manage`, como los
 * destinos de los avisos). Lo decide la matriz central (`decideAccess`): un asesor recibe 403;
 * «solo lectura» no ve Configuración y recibe el 404 genérico; un recurso de OTRA inmobiliaria, el
 * mismo 404 que uno inexistente. Separadas de `route-policies.ts` por tamaño.
 */
export const COPILOT_ROUTE_POLICIES: Readonly<Record<string, Permission>> = {
  'GET /v1/tenant/copilot': 'settings:manage',
  'POST /v1/tenant/copilot/members': 'settings:manage',
  'PATCH /v1/tenant/copilot/members/:id': 'settings:manage',
  'DELETE /v1/tenant/copilot/members/:id': 'settings:manage',
  // código de un solo uso para conectar el WhatsApp de una persona (prueba de posesión).
  'POST /v1/tenant/copilot/members/:id/pairing-code': 'settings:manage',
  // interruptor general y «Desconectar WhatsApp» (efecto inmediato).
  'GET /v1/tenant/copilot/settings': 'settings:manage',
  'PUT /v1/tenant/copilot/settings': 'settings:manage',
  'POST /v1/tenant/copilot/members/:id/disconnect': 'settings:manage',
  // historial de SOLO LECTURA en la Bandeja › Copiloto (pedidos, respuestas y propuestas;
  // de los no autorizados solo que hubo un intento) y el aviso «esta persona es del equipo».
  'GET /v1/tenant/copilot/history': 'settings:manage',
  'GET /v1/tenant/copilot/history/thread': 'settings:manage',
  'GET /v1/tenant/copilot/history/lead/:id': 'settings:manage',
  // qué emojis confirman / cancelan y por qué vía (reacción o mensaje), por inmobiliaria.
  'GET /v1/tenant/copilot/confirm': 'settings:manage',
  'PUT /v1/tenant/copilot/confirm': 'settings:manage',
  // llamadas de WhatsApp al copiloto (ElevenLabs): ajustes, «Probar», secreto de las
  // herramientas y el PIN personal de cada persona (se ve una sola vez).
  'GET /v1/tenant/copilot/voice': 'settings:manage',
  'PUT /v1/tenant/copilot/voice': 'settings:manage',
  'POST /v1/tenant/copilot/voice/test': 'settings:manage',
  'POST /v1/tenant/copilot/voice/tool-secret': 'settings:manage',
  'PUT /v1/tenant/copilot/voice/members/:id/pin': 'settings:manage',
  'DELETE /v1/tenant/copilot/voice/members/:id/pin': 'settings:manage',
  // «Imágenes con IA» (interruptor y topes diarios) y su consumo de las últimas 24 h.
  'GET /v1/tenant/copilot/images': 'settings:manage',
  'PUT /v1/tenant/copilot/images': 'settings:manage',
  // «Búsqueda en internet» del copiloto (interruptor y tope diario) y su uso de 24 h.
  'GET /v1/tenant/copilot/web': 'settings:manage',
  'PUT /v1/tenant/copilot/web': 'settings:manage',
  // versiones de una foto editada con IA (ficha de la propiedad): lo ve quien ve propiedades.
  'GET /v1/tenant/copilot/photo-versions': 'properties:read',
}

/** «Modelo para imágenes» del copiloto en la consola de IA de la plataforma (Gemini Image). */
export const COPILOT_PLATFORM_ROUTE_POLICIES: Readonly<Record<string, PlatformPermission>> = {
  'GET /platform/ai/image-routing': 'platform:ai:read',
  'PUT /platform/ai/image-routing': 'platform:ai:manage',
}
