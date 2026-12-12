import {
  copilotConfigSchema,
  copilotMemberInputSchema,
  copilotMemberSchema,
  copilotMemberUpdateSchema,
} from '../copilot'
import { copilotConfirmConfigSchema, copilotConfirmStateSchema } from '../copilot-confirm'
import {
  copilotHistoryListSchema,
  copilotHistoryPageSchema,
  copilotHistoryQuerySchema,
  copilotTeamMatchSchema,
} from '../copilot-history'
import {
  copilotImagesConfigSchema,
  copilotImagesStateSchema,
  copilotPhotoVersionsQuerySchema,
  copilotPhotoVersionsSchema,
} from '../copilot-images'
import {
  copilotPairingCodeSchema,
  copilotSwitchInputSchema,
  copilotSwitchSchema,
} from '../copilot-pairing'
import {
  copilotVoiceInputSchema,
  copilotVoicePinInputSchema,
  copilotVoicePinSchema,
  copilotVoiceSecretSchema,
  copilotVoiceStateSchema,
  copilotVoiceTestSchema,
} from '../copilot-voice'
import { copilotWebConfigSchema, copilotWebStateSchema } from '../copilot-web'
import { created, defineRoutes, deleted, json } from './types'

/** personas autorizadas del copiloto del equipo (Configuración › Notificaciones). */
export const COPILOT_ROUTE_IO = defineRoutes({
  'GET /v1/tenant/copilot': { response: json(copilotConfigSchema) },
  'POST /v1/tenant/copilot/members': {
    body: copilotMemberInputSchema,
    response: created(copilotMemberSchema),
  },
  'PATCH /v1/tenant/copilot/members/:id': {
    body: copilotMemberUpdateSchema,
    response: json(copilotMemberSchema),
  },
  'DELETE /v1/tenant/copilot/members/:id': { response: deleted },
  /** código de vinculación (sin cuerpo; 201 con el código en claro, solo esta vez). */
  'POST /v1/tenant/copilot/members/:id/pairing-code': {
    response: created(copilotPairingCodeSchema),
  },
  /** interruptor general del copiloto y «Desconectar WhatsApp» de una persona. */
  'GET /v1/tenant/copilot/settings': { response: json(copilotSwitchSchema) },
  'PUT /v1/tenant/copilot/settings': {
    body: copilotSwitchInputSchema,
    response: json(copilotSwitchSchema),
  },
  'POST /v1/tenant/copilot/members/:id/disconnect': { response: json(copilotMemberSchema) },
  /** historial de solo lectura (Bandeja › Copiloto). */
  'GET /v1/tenant/copilot/history': { response: json(copilotHistoryListSchema) },
  'GET /v1/tenant/copilot/history/thread': {
    query: copilotHistoryQuerySchema,
    response: json(copilotHistoryPageSchema),
  },
  'GET /v1/tenant/copilot/history/lead/:id': { response: json(copilotTeamMatchSchema) },
  /** emojis que confirman / cancelan y por qué vía. */
  'GET /v1/tenant/copilot/confirm': { response: json(copilotConfirmStateSchema) },
  'PUT /v1/tenant/copilot/confirm': {
    body: copilotConfirmConfigSchema,
    response: json(copilotConfirmStateSchema),
  },
  /** llamadas de WhatsApp al copiloto (el secreto y el PIN viajan una sola vez). */
  'GET /v1/tenant/copilot/voice': { response: json(copilotVoiceStateSchema) },
  'PUT /v1/tenant/copilot/voice': {
    body: copilotVoiceInputSchema,
    response: json(copilotVoiceStateSchema),
  },
  'POST /v1/tenant/copilot/voice/test': { response: json(copilotVoiceTestSchema) },
  'POST /v1/tenant/copilot/voice/tool-secret': { response: created(copilotVoiceSecretSchema) },
  'PUT /v1/tenant/copilot/voice/members/:id/pin': {
    body: copilotVoicePinInputSchema,
    response: json(copilotVoicePinSchema),
  },
  'DELETE /v1/tenant/copilot/voice/members/:id/pin': { response: json(copilotVoiceStateSchema) },
  /** «Imágenes con IA» (interruptor, topes, retención) y versiones de una foto. */
  'GET /v1/tenant/copilot/images': { response: json(copilotImagesStateSchema) },
  'PUT /v1/tenant/copilot/images': {
    body: copilotImagesConfigSchema,
    response: json(copilotImagesStateSchema),
  },
  /** «Búsqueda en internet» (interruptor y tope diario de la inmobiliaria). */
  'GET /v1/tenant/copilot/web': { response: json(copilotWebStateSchema) },
  'PUT /v1/tenant/copilot/web': {
    body: copilotWebConfigSchema,
    response: json(copilotWebStateSchema),
  },
  'GET /v1/tenant/copilot/photo-versions': {
    query: copilotPhotoVersionsQuerySchema,
    response: json(copilotPhotoVersionsSchema),
  },
})
