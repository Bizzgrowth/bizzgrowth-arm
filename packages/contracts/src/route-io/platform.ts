import { z } from 'zod'
import { aiAlertsConfigSchema } from '../ai-alerts'
import {
  aiBalanceSchema,
  aiFxRateSchema,
  aiModelListSchema,
  aiModelPriceSchema,
  aiProviderStatusSchema,
  aiRoutingSchema,
  aiSpendSchema,
} from '../ai-providers'
import { aiImageRoutingSchema } from '../copilot-images'
import { infraAlertsViewSchema } from '../infra-alerts'
import {
  moderationAlertCountSchema,
  moderationMediaItemSchema,
  moderationPropertyDetailSchema,
  moderationPropertySummarySchema,
} from '../moderation'
import {
  partnerRequestDetailSchema,
  partnerRequestSummarySchema,
  platformAuditEntrySchema,
  platformMeSchema,
  platformOverviewSchema,
  platformTenantDetailSchema,
  platformTenantSummarySchema,
} from '../platform'
import { defineRoutes, json, nonJson, page } from './types'

/*
 * LECTURAS DE LA CONSOLA DE PLATAFORMA (`GET /platform/*`): qué responde cada una, con los
 * mismos esquemas que ya usan la API y la consola. Las recorre como superadministrador la prueba
 * `apps/api/tests/security/platform-contracts.int.test.ts` (sobre exacto, esquema y campos sin
 * contrato), igual que `ROUTE_IO` para /v1. Toda ruta GET nueva de /platform debe declararse aquí.
 * Las escrituras siguen documentadas en `PLATFORM_ROUTE_POLICIES` (quién) y en sus módulos.
 */
export const PLATFORM_GET_ROUTE_IO = defineRoutes({
  'GET /platform/me': { response: json(platformMeSchema) },
  'GET /platform/overview': { response: json(platformOverviewSchema) },
  'GET /platform/partner-requests': { response: page(partnerRequestSummarySchema) },
  'GET /platform/partner-requests/:id': { response: json(partnerRequestDetailSchema) },
  'GET /platform/tenants': { response: page(platformTenantSummarySchema) },
  'GET /platform/tenants/:id': { response: json(platformTenantDetailSchema) },
  'GET /platform/audit-log': { response: page(platformAuditEntrySchema) },
  'GET /platform/moderation/alerts/count': { response: json(moderationAlertCountSchema) },
  'GET /platform/moderation/properties': { response: page(moderationPropertySummarySchema) },
  'GET /platform/moderation/properties/:id': { response: json(moderationPropertyDetailSchema) },
  'GET /platform/moderation/media': { response: page(moderationMediaItemSchema) },
  'GET /platform/moderation/media/:id/preview': {
    response: nonJson('protocol', 'miniatura WebP privada de la foto en revisión'),
  },
  'GET /platform/ai/providers': { response: json(z.array(aiProviderStatusSchema)) },
  'GET /platform/ai/providers/:provider/models': { response: json(aiModelListSchema) },
  'GET /platform/ai/providers/:provider/balance': { response: json(aiBalanceSchema) },
  'GET /platform/ai/routing': { response: json(aiRoutingSchema) },
  // «Modelo para imágenes» del copiloto (Gemini Image).
  'GET /platform/ai/image-routing': { response: json(aiImageRoutingSchema) },
  'GET /platform/ai/prices': { response: json(z.array(aiModelPriceSchema)) },
  'GET /platform/ai/spend': { response: json(aiSpendSchema) },
  // tasa USD→COP (null si aún no se ha puesto).
  'GET /platform/ai/fx-rate': { response: json(aiFxRateSchema.nullable()) },
  'GET /platform/ai/alerts': { response: json(aiAlertsConfigSchema) },
  'GET /platform/infra/alerts': { response: json(infraAlertsViewSchema) },
})
