import {
  WEBHOOK_DELIVERY_HEADER,
  WEBHOOK_EVENT_DATA_EXAMPLES,
  WEBHOOK_EVENT_HEADER,
  WEBHOOK_EVENT_ID_HEADER,
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_EVENT_TYPES,
  WEBHOOK_PREVIOUS_SECRET_HOURS,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
  WEBHOOK_TEST_EVENT,
  type WebhookEventType,
} from '@inmobiliaria/contracts'

/*
 * Sección `webhooks` (OpenAPI 3.1) del documento público: lo que el sistema del cliente RECIBE.
 * Una entrada por tipo de evento, con el cuerpo firmado y sus cabeceras.
 */

type JsonSchema = Record<string, unknown>

const webhookHeader = (name: string, description: string): JsonSchema => ({
  name,
  in: 'header',
  required: true,
  description,
  schema: { type: 'string' },
})

export function webhookOperations(): Record<string, Record<string, JsonSchema>> {
  const out: Record<string, Record<string, JsonSchema>> = {}
  const types: readonly (WebhookEventType | typeof WEBHOOK_TEST_EVENT)[] = [
    ...WEBHOOK_EVENT_TYPES,
    WEBHOOK_TEST_EVENT,
  ]
  for (const type of types) {
    const data =
      type === WEBHOOK_TEST_EVENT
        ? { message: 'Prueba de webhook desde Bizzgrowth ARM', endpointId: '<uuid>' }
        : WEBHOOK_EVENT_DATA_EXAMPLES[type]
    out[type] = {
      post: {
        operationId: `webhook_${type.replace('.', '_')}`,
        tags: ['Webhooks'],
        summary: type === WEBHOOK_TEST_EVENT ? 'Envío de prueba' : WEBHOOK_EVENT_LABELS[type],
        parameters: [
          webhookHeader(
            WEBHOOK_SIGNATURE_HEADER,
            `t=<unix>,v1=<hex>: HMAC-SHA256(secreto, "<t>.<cuerpo crudo>"). Durante ${WEBHOOK_PREVIOUS_SECRET_HOURS} h tras rotar el secreto llegan dos v1.`,
          ),
          webhookHeader(WEBHOOK_EVENT_HEADER, 'Tipo de evento'),
          webhookHeader(WEBHOOK_EVENT_ID_HEADER, 'Id del evento (igual en los reintentos)'),
          webhookHeader(WEBHOOK_DELIVERY_HEADER, 'Id de la entrega'),
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/WebhookEvent' },
              example: {
                id: '<uuid del evento>',
                type,
                createdAt: '2026-11-07T15:00:00.000Z',
                tenantId: '<uuid de tu inmobiliaria>',
                data,
              },
            },
          },
        },
        responses: {
          '2XX': {
            description: 'Recibido. Otro código o más de 10 s sin respuesta: se reintenta.',
          },
        },
      },
    }
  }
  return out
}

export const WEBHOOKS_INTRO = [
  '## Webhooks salientes',
  '',
  'En Configuración → API keys → Webhooks registras una URL https y eliges eventos; te enviamos',
  'un `POST` JSON por evento (sección `webhooks`). Verifica la cabecera',
  `\`${WEBHOOK_SIGNATURE_HEADER}: t=<unix>,v1=<hex>\`: calcula HMAC-SHA256 con tu secreto`,
  '`whsec_…` sobre `"<t>.<cuerpo crudo>"`, compáralo en tiempo constante con cada `v1` y',
  `rechaza \`t\` con más de ${WEBHOOK_SIGNATURE_TOLERANCE_SECONDS} s de diferencia. Responde 2xx en`,
  'menos de 10 s; si no, reintentamos con espera creciente (1, 3, 9, 27… min, hasta 12 h).',
  'Deduplica con el `id` del evento.',
]
