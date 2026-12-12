import { Hono } from 'hono'
import type { AppEnv } from '../context'

/*
 * Grupos de rutas RESERVADOS (los implementan otros módulos; aquí solo se montan para fijar
 * el prefijo y su política). Cualquier ruta no implementada responde 404 uniforme.
 *
 *  /internal/bot/*  Bot-gateway M2M para el servicio de IA (docs/api/ai-service.md, parte B).
 *                   Auth: `Authorization: Bearer <API_SERVICE_KEY>` + `X-Tenant-Id`; abre
 *                   `withTenant` con userId null y rol según scopes. Sin CORS ni cookies.
 *  /webhooks/*      Webhooks de proveedores: `/webhooks/whatsapp/:provider/:channelId`,
 *                   `/webhooks/stripe`. Firma verificada SIEMPRE (HMAC/token) antes de leer
 *                   datos; corren con `withSystem` hasta resolver el tenant.
 *  /public/*        Catálogo público sin sesión (`withPublicCatalog`, rol app_public) y
 *                   aprobación de visitas por token. Rate limit por IP.
 */
export function publicRoutes() {
  return new Hono<AppEnv>()
}
