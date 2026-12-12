/**
 * Constantes de la API y del servicio `media` (, pedido del usuario: "solo las variables
 * que realmente se usan"). Antes eran variables de entorno OPCIONALES que ningún servidor definía
 * (o definía con el mismo valor): perillas internas de tiempos, reintentos, retenciones, límites y
 * calidad. Ahora viven aquí con su valor y su porqué; cambiarlas es un cambio de código revisado.
 *
 * `loadEnv`/`loadMediaEnv` las mezclan en `deps.env`, así el código las lee igual que antes y las
 * pruebas pueden cambiar una con `loadEnv(fuente, { CONSTANTE: valor })` (helpers de tests/support).
 * Variables de entorno que siguen existiendo: config/env.ts y docs/arquitectura/VARIABLES.md.
 */

export type RateLimitStore = 'memory' | 'postgres'
export const VIDEO_PRESETS = [
  'ultrafast',
  'superfast',
  'veryfast',
  'faster',
  'fast',
  'medium',
  'slow',
  'slower',
  'veryslow',
] as const
export type VideoPreset = (typeof VIDEO_PRESETS)[number]

export const API_CONSTANTS = {
  // --- Servidor ---
  /** Tamaño máximo de cuerpos JSON/formularios (las subidas tienen su propio límite): 1 MiB. */
  BODY_LIMIT_BYTES: 1_048_576,
  /**
   * Tiempo máximo para recibir una petición completa (ms): 30 min. Node corta a los 5 min; una
   * parte de 16 MB de una subida de video por una red móvil lenta puede tardar más.
   */
  HTTP_REQUEST_TIMEOUT_MS: 1_800_000,
  /**
   * Dónde viven los contadores del limitador. Sin valor: `postgres` en producción (tabla
   * `rate_limit_buckets`, compartido entre réplicas) y `memory` en desarrollo y pruebas. Con
   * `REDIS_URL` las cubetas van a Redis y este almacén queda de respaldo.
   */
  RATE_LIMIT_STORE: undefined as RateLimitStore | undefined,
  /** Ventana del limitador (s) y peticiones por IP, por tenant y en autenticación por ventana. */
  RATE_LIMIT_WINDOW_SECONDS: 60,
  RATE_LIMIT_MAX: 120,
  /** peticiones por IP y ventana a `/media/*` (archivos privados y URL firmadas). */
  RATE_LIMIT_MEDIA_MAX: 900,
  RATE_LIMIT_TENANT_MAX: 600,
  RATE_LIMIT_AUTH_MAX: 10,

  // --- Auth ---
  /**
   * Inactividad máxima de la sesión en días ("mantener la sesión iniciada"); se renueva con el
   * uso (cada hora). Sin "mantener": cookie de sesión del navegador, 1 día.
   */
  AUTH_SESSION_DAYS: 7,
  /** Vida máxima ABSOLUTA de una sesión en días aunque se use a diario (ASVS 7.3.2). */
  AUTH_SESSION_ABSOLUTE_DAYS: 30,
  /** Fallos seguidos por cuenta / por IP antes del bloqueo progresivo (1, 2, 4… min). */
  AUTH_LOCKOUT_ACCOUNT_MAX: 5,
  AUTH_LOCKOUT_IP_MAX: 20,
  /** Primer bloqueo y tope del bloqueo progresivo (s). */
  AUTH_LOCKOUT_BASE_SECONDS: 60,
  AUTH_LOCKOUT_MAX_SECONDS: 3600,
  /**
   * fallos seguidos de códigos de la verificación en dos pasos (TOTP y, aparte, códigos de
   * recuperación) por usuario y por IP antes del bloqueo creciente (1, 2, 4… min hasta 1 h; el
   * usuario los recuerda 24 h). Resto de la política en `auth/two-factor-guard.ts`.
   */
  AUTH_MFA_LOCKOUT_USER_MAX: 5,
  AUTH_MFA_LOCKOUT_IP_MAX: 20,
  /** Vigencia del enlace para restablecer la contraseña (minutos). */
  AUTH_RESET_TOKEN_MINUTES: 30,
  /** Días que se conservan los eventos de acceso (`auth.auth_event`). */
  AUTH_EVENT_RETENTION_DAYS: 365,

  // --- Asistente y pasarela M2M ---
  /** Peticiones por tenant y minuto en /internal/bot/* (servicio y claves de tenant). */
  BOT_GATEWAY_RATE_LIMIT: 120,
  /**
   * Mensaje al cliente si la IA no está configurada o fallan TODOS los modelos de la cadena
   * (además se escala a un humano). tono natural, que no suene a error.
   */
  BOT_FALLBACK_MESSAGE:
    '¡Gracias por escribirnos! 🙌 Ya le paso tu mensaje a un asesor para que te responda en breve.',
  /**
   * Aviso de privacidad del asistente (Ley 1581): la primera vez que responde a un cliente
   * envía quién trata sus datos, para qué, sus derechos y el enlace al aviso. Solo las pruebas
   * lo apagan.
   */
  BOT_PRIVACY_NOTICE: true,
  /**
   * la API corta POST /agent/run a los 50 s (la IA corta su turno a los 40 s: margen de
   * 10 s). El `turn_token` lleva este plazo y la pasarela rechaza escrituras vencidas con 409
   * `TURN_EXPIRED`: nada que la IA haga después de que la API se rindió deja efectos.
   */
  AI_AGENT_TIMEOUT_MS: 50_000,
  /**
   * Solo DESARROLLO con el proveedor puente (`AI_PROVIDER=bridge`, sin plazo en la IA: otro
   * agente responde a mano). La API lo detecta en `/health` y espera hasta esto (15 min, la
   * vida del `turn_token`). En producción nunca aplica: el puente no arranca fuera de dev.
   */
  AI_BRIDGE_AGENT_TIMEOUT_MS: 900_000,
  /** días que se conservan los turnos de `ai_usage_turns` (los totales mensuales quedan). */
  AI_USAGE_RETENTION_DAYS: 90,
  /**
   * versiones publicadas del asistente en la caché de cada proceso (LRU por id de versión;
   * las versiones son inmutables, así que nunca queda vieja). 500 ≈ una por inmobiliaria activa.
   */
  ASSISTANT_CONFIG_CACHE_SIZE: 500,

  // --- Meta (WhatsApp Cloud, Instagram, Messenger) ---
  /** Versión del Graph API de WhatsApp Cloud y la de Instagram/Messenger (independientes). */
  META_GRAPH_VERSION: 'v21.0',
  META_MESSAGING_GRAPH_VERSION: 'v25.0',
  /** Idioma de las plantillas aprobadas en Meta (código de WhatsApp). */
  META_TEMPLATE_LANGUAGE: 'es',

  // --- Pools de conexiones y concurrencia del bot ---
  /**
   * Conexiones por proceso: `app_user` (consultas con RLS) y `app_admin` (sesión, perfil,
   * limitador en PostgreSQL, trabajos del sistema y los locks de cada respuesta del bot, que
   * RESERVAN una conexión mientras esperan a la IA). Antes 10 y 5: con 5 el pool de sistema se
   * agotaba con dos respuestas en curso y los webhooks esperaban segundos por una conexión.
   */
  DB_POOL_APP_MAX: 15,
  DB_POOL_ADMIN_MAX: 15,
  /**
   * Respuestas del bot a la vez por proceso (`whatsapp-reply`; cada conversación sigue en serie
   * por su `singletonKey`). Antes 2: con ~2,5 s por turno de IA, ≈ 0,8 turnos/s para TODAS las
   * inmobiliarias. Debe ser menor que DB_POOL_ADMIN_MAX (cada una reserva una conexión).
   */
  JOB_REPLY_CONCURRENCY: 6,

  // --- Jobs (pg-boss) y cachés ---
  /**
   * la ventana antes de responder es editable (nodo «Reglas y límites»). Aquí solo lo
   * interno: reintento cuando ya hay un turno en curso para ese cliente (s) y sondeo del
   * trabajo de respuesta y del de entrada (s; mínimo de pg-boss 0,5): sin él, el turno salía hasta
   * 2 s después de cerrar la ventana.
   */
  JOB_REPLY_LOCK_RETRY_SECONDS: 3,
  JOB_REPLY_POLL_SECONDS: 0.5,
  JOB_INBOUND_POLL_SECONDS: 1,
  /** Reintentos del outbox antes de dead-letter y sondeo (ms; además despierta con NOTIFY). */
  JOB_OUTBOX_MAX_ATTEMPTS: 8,
  JOB_OUTBOX_POLL_MS: 2000,
  /** TTL de la deduplicación de mensajes entrantes (horas). */
  JOB_INBOUND_DEDUP_TTL_HOURS: 48,
  /** Días que se conservan los eventos del outbox ya procesados. */
  JOB_OUTBOX_RETENTION_DAYS: 30,
  /** Días que se conservan los registros técnicos del pipeline (monitor). */
  JOB_MONITOR_LOG_RETENTION_DAYS: 90,
  /** Caché de las facetas del catálogo público por alcance (s; 0 = sin caché). */
  PUBLIC_FACETS_CACHE_SECONDS: 300,
  /**
   * Micro-caché de las lecturas públicas (inicio, listados, mapa, catálogo y ficha; s; 0 = sin
   * caché). Sumada a PUBLIC_CACHE del navegador no pasa de 60 s. Medición:
   *.
   */
  PUBLIC_RESPONSE_CACHE_SECONDS: 10,
  /**
   * Contador de visitas de la ficha pública (P-1): una misma IP suma UNA visita por inmueble
   * en esta ventana (s; recargar o volver a la ficha no infla el contador) y como máximo estas
   * peticiones por minuto. Los bots y el equipo con sesión del panel no suman (public/view-filter).
   */
  PUBLIC_VIEW_DEDUP_SECONDS: 600,
  PUBLIC_VIEW_LIMIT_PER_MINUTE: 30,
  /** Caché corta de las estadísticas del dashboard por tenant (s; 0 = sin caché). */
  DASHBOARD_STATS_CACHE_SECONDS: 30,

  // --- Webhooks salientes de la API pública ---
  /** Tiempo máximo de cada envío (ms): conexión + respuesta. */
  WEBHOOK_TIMEOUT_MS: 10_000,
  /** Intentos por entrega antes de dead-letter (backoff 1 min · 3^n, máx. 12 h: ~18 h con 8). */
  WEBHOOK_MAX_ATTEMPTS: 8,
  /** Fallos seguidos que desactivan el endpoint, siempre que lleve fallando estas horas. */
  WEBHOOK_DISABLE_AFTER_FAILURES: 20,
  WEBHOOK_DISABLE_MIN_HOURS: 12,
  /** Días que se guarda el cuerpo enviado y el registro de entregas. */
  WEBHOOK_PAYLOAD_RETENTION_DAYS: 7,
  WEBHOOK_DELIVERY_RETENTION_DAYS: 30,
  /** Sondeo del despachador de entregas (ms). */
  WEBHOOK_POLL_MS: 5000,
  /**
   * Destinos `http://` y loopback para probar con un receptor local. Solo las pruebas lo encienden
   * y con NODE_ENV=production se ignora siempre (redes privadas y metadatos, bloqueados siempre).
   */
  WEBHOOKS_ALLOW_LOCAL_TARGETS: false,

  // --- Almacenamiento ---
  /** Vigencia de una URL firmada de archivo privado (s; se redondea en tramos de ttl/4). */
  MEDIA_URL_TTL_SECONDS: 3600,

  // --- Moderación ---
  /** Segunda opinión del texto con el servicio de IA (si está configurado): solo deja alertas. */
  MODERATION_AI_TEXT: true,

  // --- Mapas: geocodificación y lugares cercanos ---
  /** Servicios públicos de respaldo (con el mapa propio se usa Photon: GEO_*_PROVIDER). */
  GEO_NOMINATIM_URL: 'https://nominatim.openstreetmap.org',
  GEO_OVERPASS_URL: 'https://overpass-api.de/api/interpreter',
  /** Países (ISO 3166-1 alfa-2) a los que se limita la búsqueda. */
  GEO_COUNTRY_CODES: ['co'] as string[],
  /** Tiempo máximo por llamada al proveedor (ms): el valor que usaba producción con Photon. */
  GEO_TIMEOUT_MS: 3000,
  /** Tiempo máximo de la consulta de lugares cercanos (Overpass suele encolar varios segundos). */
  GEO_OVERPASS_TIMEOUT_MS: 45_000,
  /** Intervalo mínimo entre llamadas a un proveedor PÚBLICO (ms): ≤ 1 req/s (Nominatim). */
  GEO_MIN_INTERVAL_MS: 1000,
  /** Peticiones a /v1/geo/* por tenant y minuto (el valor de producción con Photon propio). */
  GEO_RATE_LIMIT_PER_MINUTE: 240,
  /** Vigencia de la caché en PostgreSQL (horas): 30 días. */
  GEO_CACHE_TTL_HOURS: 720,
}

/** Constantes del servicio `media` (ffmpeg + libvips); también llegan a `deps.env` de la API. */
export const MEDIA_CONSTANTS = {
  /** Fotos y videos procesados en paralelo (ffmpeg usa todos los núcleos: 1 video). */
  MEDIA_IMAGE_CONCURRENCY: 2,
  MEDIA_VIDEO_CONCURRENCY: 1,
  /** Relleno de versiones livianas (por ancho y HLS) de lo ya existente, en paralelo. */
  MEDIA_BACKFILL_CONCURRENCY: 1,
  /** Preset de x264 (velocidad ↔ tamaño) y calidad constante (23 = estándar). */
  MEDIA_VIDEO_PRESET: 'faster' as VideoPreset,
  MEDIA_VIDEO_CRF: 23,
  /** Hilos de ffmpeg (0 = automático). */
  MEDIA_FFMPEG_THREADS: 0,
  // Límites del procesamiento (SEC-09: un archivo no puede bloquear el servicio compartido).
  /** Megapíxeles máximos de una foto (las bombas de descompresión se rechazan por la cabecera). */
  MEDIA_IMAGE_MAX_MEGAPIXELS: 100,
  /** Duración (s), lado mayor (8K = 7680) y cuadros máximos de un video. */
  MEDIA_VIDEO_MAX_SECONDS: 1800,
  MEDIA_VIDEO_MAX_SIDE: 8192,
  MEDIA_VIDEO_MAX_FRAMES: 216_000,
  /** Tiempo máximo de un trabajo de foto (ms); el de video es max(10 min, 6 × duración). */
  MEDIA_IMAGE_TIMEOUT_MS: 300_000,
  /**
   * Probabilidad de contenido adulto desde la que una foto/video lleva alerta (sigue publicada) /
   * se OCULTA solo ese archivo (única excepción automática).
   */
  MODERATION_NSFW_REVIEW: 0.4,
  MODERATION_NSFW_REJECT: 0.8,
  /** Cuadros muestreados por video para la moderación. */
  MODERATION_VIDEO_FRAMES: 6,
  /** Puerto de `GET /health` del servicio (solo red interna; el healthcheck usa 4300). */
  MEDIA_WORKER_PORT: 4300,
  /** Cada cuánto el latido comprueba la base y la cola (ms). */
  MEDIA_HEALTH_INTERVAL_MS: 15_000,
}

export type ApiConstants = typeof API_CONSTANTS
export type MediaConstants = typeof MEDIA_CONSTANTS
export type Constants = ApiConstants & MediaConstants

/** Todas las constantes (las que llegan a `deps.env` de la API). */
export const CONSTANTS: Constants = { ...API_CONSTANTS, ...MEDIA_CONSTANTS }

/**
 * Nombres de las constantes: si el entorno trae alguna (un `.env` viejo), ya no se lee. El arranque
 * lo avisa en el log (`retiredEnvKeys`) y los helpers de prueba fallan para no ignorarla en silencio.
 */
export const CONSTANT_NAMES: ReadonlySet<string> = new Set(Object.keys(CONSTANTS))
