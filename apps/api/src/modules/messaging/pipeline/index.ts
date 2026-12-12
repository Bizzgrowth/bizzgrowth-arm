/*
 * Pipeline de mensajes entrantes. Dos trabajos:
 *
 *  1. `whatsapp-inbound` (uno por mensaje, encolado por el webhook):
 *     fromMe (#ia) / grupo → dedup (inbound_dedup) → excluidos/spam (solo log) →
 *     respuesta de propietario (botones) → lead + conversación + mensaje del usuario
 *     (multimedia: descarga, storage y transcripción/descripción ANTES de guardar) → bot pausado
 *     (aviso al asesor) → programa la respuesta al MÍNIMO de la ventana del nodo «Reglas y
 *     límites» (`reply_wait_min_seconds`; una por tenant:contacto, `singletonKey`).
 *
 *  2. `whatsapp-reply`: lock advisory por contacto y por conversación → VENTANA (wait.ts:
 *     mínimo de silencio, máximo si el cliente sigue escribiendo, tope desde el primer pendiente y
 *     adjuntos aún en proceso; si no cerró, se reprograma) → junta TODOS los mensajes del cliente
 *     aún sin responder → contexto (lead, historial, citas, RAG, contexto del bot) → IA
 *     `/agent/run`. Si la IA FALLA (caída, sin saldo, plazo vencido) al cliente NO se le envía
 *     nada: escalación interna, monitor (`ai_failure`) y aviso deduplicado al equipo
 *     (ai-alerts); el vigilante reintenta un turno perdido. El mensaje de contingencia
 *     (`bot_fallback_message`) solo sale si la IA respondió VACÍO (o el filtro lo vació), con
 *     escalación. Si el cliente escribió otra vez mientras la IA pensaba, la respuesta se descarta
 *     y el turno siguiente contesta todo junto (superseded.ts) → un texto + el tramo de
 *     fotos/videos ELEGIDOS de una sola propiedad como álbum, sin repetir lo ya enviado →
 *     registra respuesta y contexto.
 *
 *  Memoria y aislamiento: la IA recibe SOLO datos del lead del trabajo (ventana reciente por
 *  presupuesto + perfil + resumen acumulado de `lead_memory`, ver memory.ts) y una credencial
 *  firmada del turno (`turn_token`) que acota `consultar_historial` a ese lead. La respuesta pasa
 *  por el filtro de salida (output-filter.ts) antes de WhatsApp; lo enmascarado queda en el
 *  monitor (`output_filter` / `blocked`). Tras responder, si hay mensajes fuera de la ventana sin
 *  resumir, se actualiza el resumen (`maybeSummarize`).
 *
 *  El contexto que recibe la IA marca cada propiedad ya mostrada y cada cita con su
 *  disponibilidad ACTUAL (`available` / `unavailable_property_ids` / `property_available`,
 *  leída de la base en este turno) y, antes de enviar, se descarta la media de cualquier
 *  propiedad que no esté `active`: nunca se reenvían fotos/videos de una vendida/inactiva.
 *
 *  Módulos: `shared.ts` (tipos de los trabajos), `inbound-media.ts` + `inbound.ts` (trabajo 1),
 *  `turn.ts` (contexto y petición a la IA), `reply.ts` + `reply-send.ts` (trabajo 2) y
 *  `delivery.ts` (envío de texto, barrera de multimedia y reparto por propiedad).
 */

export { processInbound } from './inbound'
export { albumCaption, pickMediaBatch } from './media-batch'
export { processReply } from './reply'
export {
  type InboundJob,
  type PipelineDeps,
  type ReplyJob,
  replyKey,
  serializeInbound,
} from './shared'
