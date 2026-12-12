import { check, jsonb, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core'
import { id, inList, timestamps } from './common'
import { tenants } from './tenants'

/**
 * formatos de mensajes editables por inmobiliaria (una fila por tipo). `config` es el
 * documento validado por contracts:
 *  - `assistant_menus`: menús de opciones del Empleado IA de clientes (`assistantMenusConfigSchema`).
 *  - `copilot_templates`: RESERVADO para las plantillas del copiloto (COPILOTO-REGLAS.md D3/D4:
 *    resumen, confirmación, guardado, errores, ayuda y bienvenida, individual y grupo).
 *  - `copilot_confirm` (0492): emojis que confirman / cancelan una propuesta del copiloto y
 *    por qué vía (reacción o mensaje) (`copilotConfirmConfigSchema`; lo edita `settings:manage`).
 * Sin fila = valores por defecto del código. Lo edita quien configura el asistente
 * (`assistant:configure`), con auditoría.
 */
export const MESSAGE_FORMAT_KINDS = [
  'assistant_menus',
  'copilot_templates',
  'copilot_confirm',
  // «Imágenes con IA» del copiloto (interruptor y topes diarios, `copilotImagesConfigSchema`).
  'copilot_images',
  // «Búsqueda en internet» del copiloto (interruptor y tope diario, `copilotWebConfigSchema`).
  'copilot_web',
] as const
export type MessageFormatKind = (typeof MESSAGE_FORMAT_KINDS)[number]

export const messageFormats = pgTable(
  'message_formats',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    config: jsonb('config').notNull().default({}),
    ...timestamps(),
  },
  (t) => [
    unique('message_formats_tenant_kind_key').on(t.tenantId, t.kind),
    check('message_formats_kind_check', inList('kind', MESSAGE_FORMAT_KINDS)),
  ],
)
