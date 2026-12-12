import type { Permission } from './permissions'

/*
 * Políticas de las rutas de la voz del Empleado IA (ElevenLabs): ajustes y catálogo de
 * voces de la cuenta del cliente. también los «Mensajes con opciones» (menús). Solo el administrador (`assistant:configure`); el resto de
 * actores recibe el 404 genérico. Separadas de `route-policies.ts` por tamaño.
 */
export const VOICE_ROUTE_POLICIES: Readonly<Record<string, Permission>> = {
  'GET /v1/assistant/voice': 'assistant:configure',
  'PUT /v1/assistant/voice': 'assistant:configure',
  'GET /v1/assistant/voice/catalog': 'assistant:configure',
  // mensajes con opciones (menús) del Empleado IA, editables por inmobiliaria.
  'GET /v1/assistant/menus': 'assistant:configure',
  'PUT /v1/assistant/menus': 'assistant:configure',
}
