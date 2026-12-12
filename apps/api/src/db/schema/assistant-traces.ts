import { ASSISTANT_TRACE_TRIGGERS } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { id, inList } from './common'
import { conversations, messages } from './leads'
import { tenants } from './tenants'

/*
 * TRAZA de cada turno del Empleado IA, para la Bandeja («Pensó 6 s · 3 pasos ›», plegada
 * bajo su respuesta; o «Decidió no responder: …» bajo el mensaje del cliente que la originó).
 *  - `steps`: `[{ tool, step, ok, ms, summary }]` (herramienta, paso de ASSISTANT_STEPS, si salió
 *    bien, duración y un resumen corto ya enmascarado; nunca los argumentos completos).
 *  - `reasoning`: razonamiento que entregó el proveedor (DeepSeek/Anthropic), recortado a 4 KB y
 *    con teléfonos/correos enmascarados. Nunca el prompt del sistema ni claves.
 * Es INTERNO: no se envía al cliente ni entra en el historial que recibe la IA (tabla aparte).
 * RLS (0361): la lee todo el equipo del tenant (como los mensajes); la escribe el sistema.
 * Retención 90 días (`purgeAssistantTraces`, trabajo de mantenimiento); se borra con la
 * conversación y en la supresión de datos del titular.
 */
export const assistantTurnTraces = pgTable(
  'assistant_turn_traces',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    /** Último mensaje del cliente que originó el turno. */
    triggerMessageId: uuid('trigger_message_id').references(() => messages.id, {
      onDelete: 'set null',
    }),
    /** Primer mensaje de la respuesta (null = no respondió). */
    replyMessageId: uuid('reply_message_id').references(() => messages.id, {
      onDelete: 'set null',
    }),
    /** `replied` · `no_reply`. */
    outcome: text('outcome').notNull(),
    /**
     * qué originó el turno: `message` (escribió el cliente) o `resume` (una persona le
     * devolvió el chat y el Empleado IA atendió lo que el cliente había dejado pendiente).
     */
    trigger: text('trigger').notNull().default('message'),
    /** Por qué no respondió (o la nota de la decisión), corto. */
    reason: text('reason'),
    durationMs: integer('duration_ms').notNull().default(0),
    steps: jsonb('steps').notNull().default(sql`'[]'::jsonb`),
    reasoning: text('reasoning'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('assistant_turn_traces_outcome_check', sql`outcome IN ('replied', 'no_reply')`),
    check('assistant_turn_traces_trigger_check', inList('trigger', ASSISTANT_TRACE_TRIGGERS)),
    check(
      'assistant_turn_traces_size_check',
      sql`coalesce(length(reasoning), 0) <= 4000 AND coalesce(length(reason), 0) <= 500`,
    ),
    index('idx_assistant_turn_traces_conversation').on(t.conversationId, t.createdAt.desc()),
    index('idx_assistant_turn_traces_reply').on(t.replyMessageId),
    index('idx_assistant_turn_traces_trigger').on(t.triggerMessageId),
    index('idx_assistant_turn_traces_created').on(t.createdAt),
  ],
)
