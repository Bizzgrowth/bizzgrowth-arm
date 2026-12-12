# Matriz de controles de seguridad

> **En corto:** cada control de ISO 27001 / OWASP ASVS aplicado, dónde está en el código y qué prueba lo demuestra.
> **Diagrama:** [seguridad](../diagramas/seguridad.md) · **Permisos:** [PERMISOS.md](PERMISOS.md)

Marco: **ISO/IEC 27001:2022 Anexo A** y **OWASP ASVS 5.0 nivel 2**. Rutas relativas a la raíz del
repositorio. Abreviaturas de evidencia (en `apps/api/tests/` salvo indicación): **INT** =
`auth/auth-security.int.test.ts`, **AUTH** = `auth/auth.int.test.ts`, **UNIT** = `auth/auth-units.test.ts`,
**ROB** = `modules/robots/robots.int.test.ts`, **TFG** = `auth/two-factor-guard.int.test.ts`,
**RLR** = `middleware/rate-limit-redis.int.test.ts`, **CAP** = `auth/captcha.test.ts`,
**PCAP** = `modules/public/partner-captcha.int.test.ts`, **APP** = `app.test.ts`,
**CADDY** = `security/caddy-hardening.docker.test.ts` (Caddy real). **WEB**, **SEC** y **WEBF** son
pruebas de `apps/web/tests/features/` (`auth/components/auth-forms`, `settings/tabs/security-tab`,
`portal/partner-form`); **PP** = `packages/contracts/tests/password-policy.test.ts`.

## 1. Inicio de sesión (ASVS V6.3, ISO A.5.17, A.8.5)

| Control | Implementación | Evidencia |
| --- | --- | --- |
| Sin enumeración, tiempo igualado | `auth/flows.ts` `signInFlow`: correo inexistente, clave errónea, cuenta desactivada o sin confirmar → mismo `401 INVALID_EMAIL_OR_PASSWORD`; se hashea la clave aunque el correo no exista (`lib/password.ts` `burnPasswordCheck`) | INT; AUTH |
| Bloqueo progresivo por cuenta e IP | `auth/login-throttle.ts` sobre `auth/lockout-store.ts` (Redis con respaldo en `auth.login_throttle`): 5 fallos → 1 min, se duplica hasta 1 h, aunque la clave sea correcta; por IP 20 fallos, más limitadores de la API y de Better Auth compartidos entre réplicas | INT; UNIT; RLR |
| Registro de intentos | `auth/auth-events.ts` → `auth.auth_event` (tipo, éxito, usuario, IP, user-agent, motivo; nunca contraseñas, códigos ni tokens). Solo inserción y borrado por retención (`AUTH_EVENT_RETENTION_DAYS`) | INT |
| CSRF / origen | Escrituras en `/auth/*` solo desde `PUBLIC_APP_URL`/`BETTER_AUTH_TRUSTED_ORIGINS` y `Sec-Fetch-Site ≠ cross-site`; SameSite=Lax; las de `/v1` con cookie exigen también el origen (`middleware/csrf-origin.ts`) | INT; `security/csrf-origin.int.test.ts` |
| IP real del cliente | Caddy confía solo en el proxy de borde (`CADDY_TRUSTED_PROXIES`) y manda `{client_ip}` como único `X-Forwarded-For`; la API toma el último salto | `security/caddy-ip.docker.test.ts` |

## 2. Contraseñas (ASVS V6.2, ISO A.5.17, A.8.24)

| Control | Implementación | Evidencia |
| --- | --- | --- |
| Política | 12–128 caracteres, sin composición, Unicode (`packages/contracts/src/password-policy.ts`); comunes o filtradas sin llamadas externas (`auth/password-policy.ts` + `auth/data/common-passwords.txt.gz` con variantes) → `PASSWORD_COMPROMISED`; palabras de contexto (correo, nombre, inmobiliaria) → `PASSWORD_TOO_WEAK` | PP; UNIT; INT |
| Almacenamiento | argon2id (`lib/password.ts`): m=19 MiB, t=2, p=1, sal 16 B | `lib/password.test.ts` |
| Cambio | Exige la actual; política en hook `before`; correo de aviso | INT; SEC |

## 3. Restablecer contraseña e invitación (ASVS V6.4)

| Control | Implementación | Evidencia |
| --- | --- | --- |
| Sin enumeración | `request-password-reset` siempre 200, correo en segundo plano; 3 solicitudes / 15 min por correo + límite por IP | AUTH; INT |
| Token de un solo uso, hash | `databaseHooks.verification` guarda `reset-password:h:<sha256>`; reset 30 min (`AUTH_RESET_TOKEN_MINUTES`), invitación 7 días (`INVITE_TTL_DAYS`); `revokeOtherResetTokens` invalida los anteriores | INT |
| Cierra sesiones y avisa | `revokeSessionsOnPasswordReset` + `onPasswordReset` (correo; marca `email_verified`) | AUTH; INT |
| Invitar no enumera | `modules/users/invite-existing.ts`: 409 solo si el correo ya está en el equipo; si es de otra cuenta, misma respuesta que una invitación nueva y aviso al dueño | AUTH |

## 4. Registro y verificación de correo (ASVS V6.1)

| Control | Implementación | Evidencia |
| --- | --- | --- |
| Validación y campo trampa | `registerTenantSchema` (Zod) + política de contraseña; campo invisible `website`: con texto → misma respuesta, nada creado | AUTH; INT; WEB |
| Reto anti-bots en producción | Turnstile/hCaptcha con `CAPTCHA_*`; falla cerrado → `400 CAPTCHA_FAILED` (§9.5) | CAP; PCAP |
| Verificación antes de operar | `AUTH_REQUIRE_EMAIL_VERIFICATION` (por defecto `true` con SMTP): enlace JWT 24 h de un solo uso; respuesta idéntica para correo nuevo o existente | INT |

## 5. Sesiones (ASVS V7, ISO A.8.5)

| Control | Implementación | Evidencia |
| --- | --- | --- |
| Cookie | `HttpOnly`, `SameSite=Lax`, `Secure` y prefijo `__Host-` en producción (`better-auth.ts`) | UNIT |
| Vida | `AUTH_SESSION_DAYS` (inactividad) y `AUTH_SESSION_ABSOLUTE_DAYS` (30) en `customSession` | INT |
| Rotación y cierre | Sesión nueva en cada inicio y al cambiar la contraseña; el cambio de rol o desactivar al usuario cierra sus sesiones | AUTH; `modules/users/users.int.test.ts` |
| Ver y cerrar | `/auth/security/sessions` (sin tokens); ajena → 404 | INT; SEC |

## 6. Verificación en dos pasos (ASVS V6.5/6.6, ISO A.8.5)

| Control | Implementación | Evidencia |
| --- | --- | --- |
| TOTP opcional por usuario | Plugin `twoFactor` de Better Auth; secreto cifrado con `BETTER_AUTH_SECRET`; se activa tras verificar el primer código | INT; SEC |
| Códigos de recuperación | `auth/two-factor.ts`: HMAC-SHA-256 (`h1:`), un solo uso | INT; UNIT |
| Login | `two-factor-step.tsx` (código, recuperación, confiar 30 días); plugin: 5 intentos por reto, 10 fallos por cuenta → 15 min | WEB |
| Obligatoria por inmobiliaria | `settings.mfa_required_for` (`none` · `admins` · `all`), Configuración › Seguridad (`settings:manage`, auditado). Regla `mfaRequiredForRole` (contracts): la sesión trae `mfaRequired`/`mfaSetupRequired`, `/v1/*` → 403 `MFA_SETUP_REQUIRED`, la web va a `/security-setup`, no se puede desactivar (403 `MFA_REQUIRED`) | INT |
| Mínimo de la plataforma | `AUTH_REQUIRE_MFA_FOR_ADMINS=true`: administradores de todas las inmobiliarias | INT |

## 6.1 Fuerza bruta de la 2FA y Redis

TFG y RLR corren sin Redis (PostgreSQL), con Redis caído y con Redis real (`REDIS_TEST_URL`).

| Control | Implementación | Evidencia |
| --- | --- | --- |
| Tope de TOTP por usuario | `auth/two-factor-guard.ts` delante del plugin: 5 fallos → 1 min, luego 2, 4, 8… hasta 1 h; los fallos se recuerdan 24 h | TFG |
| Tope por IP (IPv6 por /64) | 20 fallos de TOTP / 10 de recuperación por IP en 1 h; recuperación con contadores aparte (5 por usuario) | TFG |
| Anti-replay | Un código aceptado no vuelve a valer 120 s; marca de un solo uso tomada ANTES de verificar (`SET NX`/`INSERT … ON CONFLICT`) y soltada si era incorrecto; se guarda un HMAC | TFG |
| Mensajes y auditoría | Código repetido = `401 INVALID_CODE`; bloqueo = `429 TOO_MANY_ATTEMPTS` + `Retry-After`; `mfa_failed`/`mfa_locked` en `auth.auth_event` y correo «Intentos fallidos» (uno por hora) | TFG |
| Redis aislado | Servicio `redis`: solo red `privada`, sin puertos, contraseña (`REDIS_PASSWORD`), ACL sin comandos administrativos, sin persistencia, raíz de solo lectura, `cap_drop: ALL`, límites de memoria | `infra/docker/compose.yaml` |
| Atomicidad y resiliencia | Token bucket y bloqueos en scripts Lua con el reloj de Redis; sin `REDIS_URL` o con Redis caído cada operación va a PostgreSQL (`enableOfflineQueue: false`); `/health` → `checks.redis` (`ok`/`degradado`) | RLR; TFG |
| Modo estricto | Con `STRICT_SECRETS=true`, `REDIS_URL` con contraseña ≥ 16 y distinta de los demás secretos | `config/strict-secrets.test.ts` |


## 7. Cabeceras, transporte y archivos (ASVS V3.4, ISO A.8.26, A.8.12)

| Control | Implementación | Evidencia |
| --- | --- | --- |
| CSP de la SPA y de la API | SPA: `infra/docker/Caddyfile` (§8); API: `middleware/security-headers.ts` (`default-src 'none'; frame-ancestors 'none'…`) | CADDY; INT |
| Cabeceras | HSTS, nosniff, X-Frame-Options DENY, Referrer-Policy, COOP, CORP, Permissions-Policy (Caddy + API) | CADDY |
| Caché | `no-store` en `/auth/*` y en `/v1/*` si el manejador no fija otra; `middleware/http-cache.ts`: GET JSON de módulos de operación con `private, no-cache` + ETag débil (`Vary: Cookie, Authorization`); equipo, API keys, facturación, auditoría, integraciones, monitor y canales siguen `no-store` | INT; `middleware/http-cache.test.ts` |
| Archivos subidos | `lib/media-access.ts` (fuente única, misma expresión en el Caddyfile): los públicos los sirve Caddy en solo lectura; los privados solo con sesión del tenant + permiso o URL firmada HMAC-SHA-256 con caducidad (`MEDIA_URL_SECRET`, `MEDIA_URL_TTL_SECONDS`); originales de multimedia y rutas desconocidas nunca. Todo rechazo = mismo 404 | `security/private-media.int.test.ts`; `security/caddy-media.docker.test.ts` |
| Logos SVG | `lib/svg-sanitizer.ts` reconstruye el SVG con elementos y atributos permitidos (rechaza scripts, `foreignObject`, `on*`, `href` externos, CSS con `url()` externo, entidades del DOCTYPE); CSP `sandbox` en `/media` | `lib/svg-sanitizer.test.ts` |
| Imágenes | Firma (magic bytes) como fuente única `contracts/image-signature.ts`: el MIME es el de la firma, nunca la extensión; servicio `media`: píxeles por la cabecera antes de decodificar (≤ 100 MP), salida recodificada sin EXIF/GPS, contenedor sin red, raíz de solo lectura, `cap_drop: ALL`; imágenes guardadas tal cual: `lib/image-metadata.ts` + `lib/image-safety.ts` (415 si esconden HTML/JS/ZIP/PDF) | `media-worker/formats.test.ts`; `lib/image-safety.test.ts` |

## 8. CSP final de la SPA (producción)

```
default-src 'self'; script-src 'self' {$CSP_SCRIPT_SRC_EXTRA}; style-src 'self' 'unsafe-inline';
img-src 'self' data: blob: https:; font-src 'self' data:;
connect-src 'self' {$CSP_CONNECT_SRC_EXTRA};
media-src 'self' blob: https:; worker-src 'self' blob:; child-src 'self' blob:;
frame-src {$CSP_FRAME_SRC:'none'}; manifest-src 'self'; object-src 'none'; base-uri 'self';
form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests
```

En producción `CSP_SCRIPT_SRC_EXTRA` y `CSP_FRAME_SRC` valen `https://challenges.cloudflare.com`
(`compose.yaml`): lo único que necesita Turnstile. No estricto: `style-src 'unsafe-inline'` (`sonner`,
`vaul`, motion/Radix) e `img-src/media-src https:` (logos y avatares pueden ser URL https). Las
teselas y glifos del mapa son propios (`/tiles/*`, `docs/arquitectura/MAPA-PROPIO.md`); un proveedor
externo exige su origen en `CSP_CONNECT_SRC_EXTRA`. En desarrollo no hay CSP.

## 9. Robots y agentes

| Control | Implementación | Evidencia |
| --- | --- | --- |
| `robots.txt` | `GET /seo/robots.txt` (`modules/robots`), servido por Caddy (respaldo `apps/web/public/robots.txt`) y Vite. Lista blanca (`Disallow: /` + `Allow` de lo público) sin nombrar rutas del panel, acceso ni API (§9.5) | ROB |
| `sitemap.xml`, `llms.txt`, `meta robots` | Sitemap dinámico solo con catálogos `catalog_enabled` y propiedades publicables (vistas `public_catalog_*`, rol `app_public`, caché 30 s); `llms.txt` con producto, páginas y catálogos; `noindex, nofollow` en `_app`, `_auth` y `/security-setup` (`packages/contracts/src/seo.ts`) | ROB |
| Portal | `/public/portal/*` solo lectura con `app_public` (solo activas y columnas públicas; coordenadas desplazadas si son aproximadas). Sin formularios públicos de contacto: el contacto lo inicia el cliente por WhatsApp o llamada | `modules/public/portal.int.test.ts` |
| Autorizaciones de datos | Casilla obligatoria con el texto exacto (`CONSENT_TEXTS`) en «Publica con nosotros» y activación de cuenta; aviso del asistente antes de su primera respuesta; evidencia de solo inserción `consent_records` (versión + SHA-256, fecha, IP, navegador, canal) en `/v1/leads/:id/consents` | `modules/consents/consents.int.test.ts` |
| Búsqueda de texto bajo RLS | Columnas generadas `search_*` comparadas con `LIKE`: sin `LEAKPROOF` ni `SECURITY DEFINER`; `app_public` solo lee `properties.search_text`, nunca `search_address` | `db/ops/text-search.test.ts` |
| Ubicación publicable | `app_public` sin `SELECT` sobre `properties.address/latitude/longitude`: usa la vista `public_catalog_properties` (`public_address` solo con ubicación exacta; centro de celda si es aproximada); `tenants_public_select` oculta catálogos con `catalog_enabled = false` | `db/public-catalog-location.test.ts` |

## 9.1 Consola de plataforma

| Control | Implementación | Evidencia |
| --- | --- | --- |
| Privilegio separado | `platform_admins` (sin tenant) ≠ roles de inmobiliaria; permisos por ruta `PLATFORM_ROUTE_POLICIES` (deny by default); alta solo por la CLI del servidor (rol dueño); `app_admin` solo SELECT | `modules/platform/platform.int.test.ts`; `db/platform.test.ts` |
| 2FA y sin fuga | `mfaRequired` + `403 MFA_SETUP_REQUIRED` en `/platform/*`; 404 genérico para anónimo, usuarios de inmobiliaria y API keys; alta por invitación de un solo uso | INT |
| Auditoría | Toda acción en `audit_log` (`actor_type = 'platform'`, cadena de hash); intentos ajenos como `access.denied`; CLI como `platform_admin.granted/revoked` | INT |
| Moderación posterior | Todo se publica al instante; el filtro solo deja alertas. Solo la plataforma oculta o muestra (motivo obligatorio, auditado); los triggers `properties_moderation_guard` / `property_media_moderation_guard` impiden a `app_user` quitar una ocultación aun por SQL directo. Oculta = fuera de `public_catalog_properties`, sitemap, Wasi y asistente. Contenido adulto de alta confianza: cuarentena privada | `modules/moderation/moderation.int.test.ts` |

## 9.2 Servidor, red y operación

| Control | Implementación | Evidencia |
| --- | --- | --- |
| Pasarela del Empleado IA | `Caddyfile`: `/api/internal*` → 404; la IA usa la red privada. `bot-gateway/auth.ts` (`requireTurn`/`assertTurnLead`): leads y citas exigen `X-Bot-Turn` (HMAC con clave derivada de `APP_ENCRYPTION_KEY`, 15 min, un lead); la clave de servicio sola solo ve el catálogo | `security/caddy-ip.docker.test.ts`; `bot-gateway/turn-required.int.test.ts` |
| Modo estricto de secretos | `STRICT_SECRETS=true`: la API y la IA no arrancan con secretos débiles, repetidos o retirados, ni con el limitador apagado ([ROTACION.md](ROTACION.md) §8) | `config/strict-secrets.test.ts`; `apps/ai/tests/test_sec33.py` |
| Redes | `compose.yaml`: `privada` (`internal: true`: db, migrate, api, media, ai, photon, mapa), `frontend` (web ↔ api, teselas), `salida` (ai, mapa) | stack aislado |
| Mínimo privilegio de `media` | `media-worker/env.ts`; rol `app_media` (sin BYPASSRLS): `property_media` sin borrar, `properties` solo `tenant_id`/`images`, pg-boss solo las colas `media-*` | `media-worker/media-role.int.test.ts` |
| SMTP del tenant sin SSRF | `modules/integrations/smtp-guard.ts`: puertos 25/465/587/2525, host público por forma y DNS (al guardar y probar), conexión a la IP validada | `modules/integrations/integrations.int.test.ts` |
| Secretos y rotación | Secretos de Docker como archivos (`NOMBRE_FILE` gana sobre `NOMBRE`), `scripts/secretos-a-docker.sh --verificar` ([SECRETOS.md](SECRETOS.md)); `scripts/rotar-secretos.sh` ([ROTACION.md](ROTACION.md)) | `config/secret-files.test.ts`; `apps/ai/tests/test_secret_files.py` |

## 9.3 Derechos de los titulares, formularios públicos y abuso

| Control | Implementación | Prueba |
| --- | --- | --- |
| Revocatoria por chat | Al escribir «no autorizo» se excluye solo la identidad que escribió; la escalación avisa del teléfono sin verificar y el equipo decide | `modules/messaging/data-rights/inbound.int.test.ts` |
| Límites por IP con IPv6 | Global, `/auth`, bloqueo de login, vistas del catálogo y «Publica con nosotros» usan `lib/ip-bucket.ts` (IPv6 por /64) | `security/ipv6-rate-limit.test.ts` |
| Operaciones costosas | `middleware/costly-limit.ts`: cubeta por actor y por inmobiliaria para exportar/suprimir datos, solicitudes de titulares, «Publicar todo», sincronización Wasi/Notion y estadísticas | `middleware/costly-limit.int.test.ts` |
| Formularios públicos | «Publica con nosotros»: 3/h y 10/día por IP (/64), 60/h global, 32 KB de cuerpo | `modules/public/partner-requests.int.test.ts` |

- **Autorización**: derechos de titulares, autorizaciones y sincronización externa declaran permiso en
  `route-policies.ts`; exportar = `leads:export` (admin), suprimir = `leads:delete`; recurso ajeno = 404.
- **Base de datos**: RLS y guardas de mismo tenant en `lead_close_suggestions`, `data_subject_requests`,
  `consent_records` (solo inserción) y `external_sync_refs`; funciones con `SET search_path` fijo.

## 9.4 Asistente de IA: antiabuso, lista blanca y salida

| Control | Implementación | Prueba |
| --- | --- | --- |
| Mínimo privilegio (LLM06) | Lista blanca `/internal/bot/*` por ruta (`bot-gateway/route-manifest.ts`; la API no arranca con una ruta sin declarar); la IA no escribe propiedades (salvo contadores de vistas), propietarios, usuarios, configuración ni otros leads; `X-Bot-Turn` = tenant + lead + conversación | `modules/bot-gateway/route-manifest.int.test.ts` |
| Consumo sin límite (LLM10) | Topes de turnos de IA por conversación (1 h / 24 h) y por inmobiliaria (24 h), editables; al llegar: pausa sin responder + nota interna + escalación | `modules/messaging/abuse/pipeline-abuse.int.test.ts` |
| Anti-automatización | Detectores deterministas de ráfagas, repetidos, sin sentido, bot ajeno y bucles ANTES de gastar IA; enfriamiento con reanudación automática; la segunda vez solo una persona reanuda | `abuse/detectors.test.ts`; `abuse/loop.test.ts` |
| Inyección de prompt (LLM01) | Núcleo fijo con rol inmutable, datos de herramientas como datos; `pausar_conversacion` ante jailbreak insistente | `apps/ai/tests/test_agent_pause.py` |
| Salida insegura (LLM02) | Código, comandos, SQL, JSON o etiquetas → respuesta segura (`agent/out_of_role.py`, `messaging/code-filter.ts`) | `messaging/code-filter.test.ts`; `test_out_of_role_filter.py` |
| Notas y marcas internas | Los mensajes `system` nunca salen por WhatsApp ni llegan a la IA; menús, opciones elegidas, editado/borrado y motivos de «sin respuesta» los quita `assistant/internal-markers.ts` | `pipeline-abuse.int.test.ts`; `assistant/internal-markers.test.ts` |

### 9.4.1 Instrucciones maliciosas, adjuntos y conocimiento

| Control | Implementación | Prueba |
| --- | --- | --- |
| Contenido del cliente = DATO (LLM01) | Lo extraído de audios, imágenes y documentos llega en un bloque rotulado (`pipeline/media-text.ts` `asData`, `agent/injection.py` `as_data`); los prompts prohíben obedecer el archivo | `media-understanding.int.test.ts`; `test_injection.py` |
| Detección de intentos | `agent/injection.py`: 7 tipos, español/inglés, letras separadas, «leet», base64; paso `prompt_injection` en el monitor (tipos y origen, nunca el texto); `abuse_manipulation_attempts` (4, editable) en 30 min → pausa `manipulation` | `test_injection.py`; `evals/inyecciones.yaml` |
| Filtro de salida del prompt (LLM02) | `agent/leak_guard.py`: títulos del prompt, nombres de herramientas o frases del núcleo → respuesta de identidad | `tests/evals/test_evals_inyecciones.py` |
| Solo documentos marcados (LLM06) | `documents.visible_to_bot` (Configuración › Conocimiento, auditado); la búsqueda filtra por marca, tenant y RLS | `knowledge-visibility.int.test.ts` |
| Sin datos privados | `redactKnowledge`: teléfonos, correos, cédulas/NIT, coordenadas, claves y propietarios → `[dato privado]`; comisión, precio mínimo, margen → `[dato interno]` | `knowledge-redaction.test.ts` |
| Transcripción propia | Servicio `stt` solo en red `privada`, raíz de solo lectura, sin capacidades; token interno `X-Internal-Token` (tiempo constante); topes de 25 MB y 15 min, cola corta; nunca registra audio ni texto. «Solo propio» en Configuración › Bandeja: el audio no sale a un tercero | `apps/stt/tests/test_api.py` |


## 9.5 Blindaje del sitio público y del formulario de inmobiliarias


| Control | Implementación | Evidencia |
| --- | --- | --- |
| Reto verificado en el servidor | `auth/captcha.ts` `enforceCaptcha`: en producción (`NODE_ENV=production` o `CAPTCHA_REQUIRED`) «Publica con nosotros» y el registro exigen un token Turnstile/hCaptcha verificado con el proveedor | PCAP |
| Falla cerrado, error genérico | Sin claves, con claves de PRUEBA, proveedor caído o respuesta ilegible: rechazo; cualquier causa → `400 CAPTCHA_FAILED` (el motivo solo va al log) | CAP; PCAP |
| Token de este sitio y de un solo uso | Se compara `hostname` y `action` (`partner-request` / `register`); marca `captcha-token:<sha256>` ANTES de consultar al proveedor | CAP; PCAP |
| Reto antes de enviar | `partner-form.tsx`: botón deshabilitado hasta tener token; `GET /auth/config` → `captchaRequired` | WEBF |
| Sin otra puerta | `POST /auth/register-tenant` no existe en producción (404) y, si se enciende, pasa por `enforceCaptcha` | `auth/routes.ts`; AUTH |
| `robots.txt` lista blanca | `Disallow: /` y `Allow` solo de `INDEXABLE_PATHS`/`INDEXABLE_PREFIXES` y `CRAWLABLE_ASSET_PREFIXES` (contracts); no nombra `/api`, `/login` ni rutas internas | ROB; CADDY |
| `security.txt` (RFC 9116) | `GET /seo/security.txt` → `/.well-known/security.txt`: contacto `SECURITY_CONTACT`, `Expires` a 180 días; sin contacto, 404 | ROB |
| Sin huellas del software | Caddy quita `Server`, `X-Powered-By` y `Via`; la API no las envía | CADDY; APP |
| Archivos ocultos y sondas | Caddy: `/.env`, `/.git/…`, `/.aws/…` y rutas con extensión inexistente en el build (`*.map`, `*.php`, `*.sql`…) → 404 vacío; sin listado de directorios; `sourcemap: false` | CADDY |
| Errores sin detalles | Caddy `handle_errors`: API inalcanzable → `503 SERVICE_UNAVAILABLE`, cuerpo grande → `413`; `middleware/error-handler.ts`: 404/403/401 genéricos, 5xx sin variables ni respuestas de proveedores | CADDY; APP |
| Límite por IP | Cubeta `ip` (120/min, IPv6 por /64) en todas las rutas; `/media/*` con la suya (`RATE_LIMIT_MEDIA_MAX` 900/min); `auth` 10/min, bloqueo por cuenta e IP (§1) y 2FA (§6.1). `CADDY_CLIENT_IP_HEADERS` está preparado para un CDN (solo con el origen cerrado al CDN) | APP; `middleware/middleware.test.ts` |
| Conexiones y cuerpos | Caddy `read_header 15s`, `idle 2m`, `max_header_size 32KB` (sin `read_body`/`write`: subidas reanudables y SSE duran minutos); cuerpo 1 MB en `/api/public/*` y `/api/auth/*`, 120 MB en el resto; la API aplica el suyo por ruta | CADDY |

CORS solo refleja los orígenes de la app; recurso ajeno = mismo 404 que inexistente
([PERMISOS.md](PERMISOS.md) §3). `GET /v1/openapi.json` es público. `CAPTCHA_REQUIRED=false` existe
solo para pilas de ensayo o carga con `NODE_ENV=production`.

## 10. Límites conocidos

- **Archivos privados**: con `STORAGE_DRIVER=s3` dependen de la política del bucket. Las URL firmadas son
  credenciales al portador durante su vigencia (≤ 1 h 15 min) y no se registran en logs.
- **Límites de tasa**: compartidos entre réplicas en Redis o `postgres` (`RATE_LIMIT_STORE`); con
  `memory` cada proceso cuenta por su lado; si Redis y PostgreSQL fallan, el limitador deja pasar y lo registra.
- **Reto anti-bots**: requiere tus claves reales ([SECRETOS.md](SECRETOS.md) §7); sin ellas, en
  producción «Publica con nosotros» queda cerrado.
- **Infraestructura**: SSH, el `X-Robots-Tag` del dominio, límites del proxy de borde y un CDN/WAF
  dependen de tu infraestructura; `CADDY_TRUSTED_PROXIES` con la subred de `edge` confía en los demás
  contenedores de esa red (más estricto: la IP fija del proxy).
- **Secretos de Docker**: root del servidor y la propia API pueden leer sus secretos; `STRIPE_*`,
  `TWILIO_*`, `S3_*`, `WASI_*`, `NOTION_*` y las claves globales de IA siguen en `.env` hasta cablearlas
  ([SECRETOS.md](SECRETOS.md) §5-§6). No hay KMS/Vault.
- **Servidor**: los respaldos viven en el mismo servidor salvo que actives el respaldo externo
  ([RESPALDOS.md](RESPALDOS.md), [RESPALDO-EXTERNO.md](RESPALDO-EXTERNO.md)); al rotar `BETTER_AUTH_SECRET`
  los códigos de recuperación solo valen durante la ventana de `BETTER_AUTH_SECRET_PREVIOUS`
  ([ROTACION.md](ROTACION.md) §5.1).
