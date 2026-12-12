# @inmobiliaria/contracts

Esquemas Zod 4 y tipos compartidos entre `apps/api` y `apps/web` (y base del contrato con `apps/ai`). Un archivo por
dominio en `src/`, con barrel `src/index.ts`; cada archivo documenta en su cabecera los endpoints que lo usan.

| Archivo o carpeta | Contenido |
|---|---|
| `api.ts` | Sobre uniforme `ok()` / `fail()`: `{ success: true, data }` y `{ success: false, error: { code, message, details? } }` |
| `common.ts` | Códigos de error, uuid, paginación, dinero, fechas ISO, `normalizePhone` (E.164), esquemas estrictos (`strictDeep`, `patchSchemaOf`) |
| `enums.ts` | **Fuente única** de los valores con CHECK en la BD (el esquema Drizzle los importa) |
| `permissions.ts` | Matriz rol → permisos (`roleHasPermission`) para API y web; origen de las tablas de `docs/seguridad/PERMISOS.md` (las genera `apps/api/src/security/permissions-doc.ts`) |
| `route-policies*.ts` | Permiso de CADA ruta (`API_ROUTE_POLICIES`, plataforma, copiloto, inbox, voz, rutas externas): la API no arranca si una ruta no lo declara |
| `route-io.ts`, `route-io/` | Registro `ROUTE_IO`: por cada `MÉTODO /patrón`, cuerpo, consulta y respuesta (`RouteBody`, `RouteQuery`, `RouteData`); la conformidad de la API toma de aquí toda respuesta GET |
| `role-rules.ts` | Reglas por rol compartidas API ⇄ panel (reasignar/resolver escalaciones, omitir aprobación del propietario, quitar miembros) |
| `assistant/` | Asistente configurable: nodos, esquema de configuración, migraciones de versión, bloque de runtime para la IA, chat de prueba, consumo (`docs/arquitectura/ASISTENTE-CONFIGURABLE.md`) |
| `copilot*.ts`, `voice.ts`, `menus/` | Copiloto del equipo, voz y menús de WhatsApp |
| `auth*.ts`, `users.ts`, `tenants.ts`, `password-policy.ts`, `guards.ts`, `audit.ts` | Sesión, invitaciones, configuración del tenant, seguridad de cuentas, auditoría |
| `properties.ts`, `owners.ts`, `leads.ts`, `lead-*.ts`, `conversations.ts`, `inbox*.ts`, `escalations.ts`, `appointments.ts`, `agenda.ts`, `appointment-*.ts` | Dominios del CRM, Bandeja y agenda |
| `automations.ts`, `client-automations.ts`, `excluded-contacts.ts`, `api-keys.ts`, `documents.ts`, `integrations.ts`, `channels.ts`, `whatsapp*.ts` | Configuración y canales |
| `ai-providers.ts`, `ai-alerts.ts`, `spam.ts` | Proveedores de IA, avisos de fallas y spam de contenido |
| `public-api*.ts`, `webhooks.ts` | API pública con API keys (`PUBLIC_API_OPERATIONS`, OpenAPI) y webhooks salientes |
| `public-catalog.ts`, `public-saved.ts`, `public-similar.ts`, `seo.ts`, `site.ts` | Portal público: catálogo, guardados, similares, SEO |
| `platform.ts`, `moderation.ts`, `billing.ts` | Consola de plataforma, moderación de contenido, catálogo de planes (`PLAN_CATALOG`) |
| `legal.ts`, `consents.ts`, `data-rights.ts`, `lead-export.ts`, `business-days.ts`, `contact-hours.ts` | Ley 1581 (textos, autorizaciones, derechos de los titulares), plazos en días hábiles y franja de contacto |
| `external-sync.ts`, `imports.ts`, `import-fields*.ts` | Sincronización externa e importación masiva |
| `property-media.ts`, `images.ts`, `media-types.ts`, `property-extraction.ts`, `geo*.ts` | Multimedia, mapas y ubicación pública |
| `dashboard*.ts`, `monitor.ts`, `realtime.ts`, `health.ts` | Vistas agregadas, monitor, SSE |

Convenciones: JSON en camelCase en `/v1/*`; los documentos jsonb (`settings`, `preferences`, `config`, `history`)
conservan claves snake_case tal como se guardan. Guía de la API: `docs/arquitectura/API.md`.

Pruebas en `packages/contracts/tests/` (misma estructura que `src/`).
