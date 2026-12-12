import { z } from 'zod'
import { CONSTANT_NAMES, CONSTANTS, type Constants } from './constants'
import { resolveSecretFiles } from './secret-files'
import { strictSecretIssues } from './strict-secrets'

/*
 * Variables de entorno de la API (fuente única: docs/arquitectura/VARIABLES.md). Solo lo que
 * cambia por entorno: secretos, URLs/puertos/orígenes, credenciales de integraciones e
 * interruptores que usan desarrollo, pruebas o E2E. Las perillas internas (tiempos, reintentos,
 * retenciones, límites, calidad de media) son constantes: config/constants.ts.
 */

/** Cadena vacía en el .env equivale a "no configurada". */
const opt = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional())

const url = z.url()

/** Booleano desde texto (`true|false|1|0`); vacío = valor por defecto. */
const bool = (def: boolean) =>
  z.preprocess(
    (v) => (v === '' || v === undefined ? def : v === true || v === 'true' || v === '1'),
    z.boolean(),
  )

/** Lista separada por comas (`a,b`); vacío = []. */
const csv = z.preprocess(
  (v) =>
    typeof v === 'string'
      ? v
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean)
      : [],
  z.array(z.string()),
)

/** Vacío = no definida (para los valores con `.default`). */
const blank = (v: unknown) => (v === '' ? undefined : v)

export const envSchema = z.object({
  // --- Núcleo (obligatorias: sin ellas la API no arranca) ---
  DATABASE_URL: z.string().min(1),
  DATABASE_ADMIN_URL: z.string().min(1),
  BETTER_AUTH_SECRET: z.string().min(32, 'mínimo 32 caracteres'),
  /**
   * Rotación de BETTER_AUTH_SECRET (docs/seguridad/ROTACION.md §5): secretos ANTERIORES,
   * separados por comas, que SOLO sirven para aceptar los códigos de recuperación de la 2FA
   * guardados con ellos (el código usado se re-guarda con el actual antes de consumirse).
   * Nunca firman ni verifican sesiones, enlaces de verificación ni URL de `/media`. Exige
   * BETTER_AUTH_SECRET_PREVIOUS_UNTIL (fin de la ventana, como mucho 30 días por delante).
   */
  BETTER_AUTH_SECRET_PREVIOUS: csv,
  /** Fin de la ventana de BETTER_AUTH_SECRET_PREVIOUS (ISO 8601 con zona). Pasada, se ignora. */
  BETTER_AUTH_SECRET_PREVIOUS_UNTIL: opt(z.iso.datetime({ offset: true })),
  APP_ENCRYPTION_KEY: z.string().min(32, 'mínimo 32 caracteres'),
  /** Claves anteriores (rotación), separadas por comas: solo para descifrar. */
  APP_ENCRYPTION_KEY_PREVIOUS: csv,
  PUBLIC_APP_URL: url,
  API_PUBLIC_URL: url,
  AI_SERVICE_URL: url,
  AI_INTERNAL_TOKEN: z.string().min(16, 'mínimo 16 caracteres'),
  /**
   * `index.html` de la SPA en la red interna (prod: http://web:8080/index.html). Lo usa
   * `GET /seo/p/*` para servir el catálogo público con meta/OG/JSON-LD. Opcional.
   */
  WEB_INTERNAL_URL: opt(url),

  /**
   * SEC-33: reglas de producción para los secretos (config/strict-secrets.ts). APAGADO por
   * defecto; se enciende tras rotar los secretos del servidor (ROTACION.md §8).
   */
  STRICT_SECRETS: bool(false),
  /** SHA-256 (hex, separados por comas) de secretos retirados: con STRICT_SECRETS no arrancan. */
  RETIRED_SECRET_HASHES: csv,

  // --- Servidor ---
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4100),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Detrás de Caddy/Vite: la IP del cliente sale de X-Forwarded-For (último salto). */
  TRUST_PROXY: bool(true),
  /** Limitador de peticiones (las pruebas y E2E lo apagan; los límites: config/constants.ts). */
  RATE_LIMIT_ENABLED: bool(true),
  /**
   * Redis propio (`redis://:<contraseña>@redis:6379/0`, la fija el compose con
   * REDIS_PASSWORD) para el limitador, los bloqueos por intentos (login y 2FA) y el anti-replay
   * de los códigos TOTP. Vacía = sin Redis (todo en PostgreSQL, como antes). Si Redis cae, la API
   * sigue con PostgreSQL y `/health` lo informa (`checks.redis: degradado`).
   */
  REDIS_URL: opt(z.string().regex(/^rediss?:\/\//, 'debe empezar por redis:// o rediss://')),

  // --- Auth (Better Auth) ---
  /** Orígenes extra permitidos (además de PUBLIC_APP_URL), separados por comas. */
  BETTER_AUTH_TRUSTED_ORIGINS: csv,
  /**
   * Exigir confirmar el correo antes de entrar (registro de inmobiliaria). Solo actúa si el
   * correo (SMTP) está configurado; sin SMTP la cuenta queda verificada y se avisa en el log.
   * Las pruebas y E2E lo apagan.
   */
  AUTH_REQUIRE_EMAIL_VERIFICATION: bool(true),
  /**
   * Registro PÚBLICO de inmobiliarias (`POST /auth/register-tenant`). Apagado por defecto
   * La ruta no se
   * monta y responde el 404 genérico. Solo las pruebas de integración lo encienden para crear
   * inmobiliarias aisladas por HTTP (ver src/test-env.ts).
   */
  AUTH_PUBLIC_REGISTRATION: bool(false),
  /** Mínimo de la plataforma: verificación en dos pasos (TOTP) obligatoria para administradores. */
  AUTH_REQUIRE_MFA_FOR_ADMINS: bool(false),
  /**
   * Reto anti-bots de los formularios sin sesión («Publica con nosotros», registro): `turnstile`
   * (Cloudflare) o `hcaptcha`. En producción es OBLIGATORIO: sin las tres variables el formulario
   * se rechaza (falla cerrado, auth/captcha.ts).
   */
  CAPTCHA_PROVIDER: opt(z.enum(['turnstile', 'hcaptcha'])),
  /**
   * exigir el reto. Vacío = `true` en producción y `false` en desarrollo/pruebas. Solo se
   * pone `false` en pilas de ensayo o de carga que corren con NODE_ENV=production sin Internet.
   */
  CAPTCHA_REQUIRED: opt(
    z.preprocess((v) => (typeof v === 'string' ? v === 'true' || v === '1' : v), z.boolean()),
  ),
  /** Clave pública del sitio (la web la recibe por GET /auth/config). */
  CAPTCHA_SITE_KEY: opt(z.string()),
  /** Clave secreta del reto (solo servidor). */
  CAPTCHA_SECRET_KEY: opt(z.string()),

  // --- IA ---
  /** Gemini global (extracción, monitor; respaldo si la inmobiliaria no configura la suya). */
  GOOGLE_API_KEY: opt(z.string()),
  OPENAI_API_KEY: opt(z.string()),

  // --- Bot-gateway M2M (servicio de IA → API) ---
  /** Clave de servicio que el servicio de IA envía como `Authorization: Bearer`. */
  API_SERVICE_KEY: opt(z.string().min(32, 'mínimo 32 caracteres')),

  // --- WhatsApp ---
  EVOLUTION_API_URL: opt(url),
  EVOLUTION_API_KEY: opt(z.string()),
  /**
   * base del webhook que Evolution llama (red interna, p. ej. `http://api:4100`). Sin ella:
   * WHATSAPP_WEBHOOK_BASE_URL o API_PUBLIC_URL. Cambia por entorno (compose de prod la fija).
   */
  EVOLUTION_WEBHOOK_BASE_URL: opt(url),
  META_APP_ID: opt(z.string()),
  META_APP_SECRET: opt(z.string()),
  /**
   * id de la configuración de "Facebook Login for Business" (Embedded Signup de WhatsApp).
   * Con META_APP_ID aparece "Conectar con Facebook"; sin ella, solo "pega el token".
   */
  META_WA_CONFIG_ID: opt(z.string()),
  // --- Instagram Direct / Messenger (plataforma de mensajería de Meta) ---
  /** App de Instagram (API de Instagram con inicio de sesión de Instagram): id y secreto. */
  INSTAGRAM_APP_ID: opt(z.string()),
  /** Firma `X-Hub-Signature-256` de los webhooks de Instagram (si el canal no trae la suya). */
  INSTAGRAM_APP_SECRET: opt(z.string()),
  /**
   * Token de verificación del webhook COMPARTIDO de la app de la plataforma
   * (`/webhooks/instagram`, `/webhooks/messenger`). Sin él solo funcionan las URLs por canal.
   */
  META_WEBHOOK_VERIFY_TOKEN: opt(z.string().min(8)),
  /** Base de las URLs de webhook registradas en los proveedores (por defecto API_PUBLIC_URL). */
  WHATSAPP_WEBHOOK_BASE_URL: opt(url),
  TWILIO_ACCOUNT_SID: opt(z.string()),
  TWILIO_AUTH_TOKEN: opt(z.string()),

  // --- Jobs (pg-boss) ---
  /** Arranca workers, cron y despachador del outbox en este proceso. */
  JOBS_ENABLED: bool(true),

  // --- Límites del plan ---
  /**
   * Límites de PLAN (propiedades, usuarios, leads del mes, suscripción inactiva, almacenamiento,
   * IA del panel por día). Por defecto APAGADOS: el negocio es una alianza, no un SaaS cobrado
   * por plan. Los límites anti-abuso por minuto/IP y los
   * tamaños máximos por archivo NO dependen de esto.
   */
  PLAN_LIMITS_ENABLED: bool(false),

  // --- Stripe ---
  STRIPE_SECRET_KEY: opt(z.string()),
  STRIPE_WEBHOOK_SECRET: opt(z.string()),
  /** Precio mensual del plan `esencial`. Un plan nuevo X usa STRIPE_PRICE_X_MONTHLY. */
  STRIPE_PRICE_ESENCIAL_MONTHLY: opt(z.string()),

  // --- Correo (SMTP) ---
  SMTP_HOST: opt(z.string()),
  SMTP_PORT: opt(z.coerce.number().int().positive()),
  SMTP_USER: opt(z.string()),
  SMTP_PASS: opt(z.string()),
  SMTP_FROM: opt(z.string()),
  /**
   * Correo de la plataforma que recibe el aviso de cada solicitud de inmobiliaria ("Publica con
   * nosotros"). Opcional: sin él (o sin SMTP) la solicitud solo se guarda en `partner_requests`.
   */
  PLATFORM_CONTACT_EMAIL: opt(z.string().trim().email()),
  /**
   * contacto para reportes de seguridad que publica `/.well-known/security.txt` (RFC 9116).
   * Un buzón GENÉRICO del equipo (`mailto:seguridad@…`) o una URL https; nunca un correo personal.
   * Vacío = no se publica el archivo (404).
   */
  SECURITY_CONTACT: opt(
    z
      .string()
      .trim()
      .max(200)
      .regex(/^(mailto:[^\s@]+@[^\s@]+\.[^\s@]+|https:\/\/\S+)$/, 'debe ser mailto:… o https://…'),
  ),
  /**
   * clave de IndexNow (Bing, Yandex, Seznam, Naver…; Google NO usa IndexNow). NO es secreta:
   * se publica en `/<clave>.txt`. 32 caracteres hexadecimales (`openssl rand -hex 16`). Vacía = sin
   * archivo de clave ni avisos.
   */
  INDEXNOW_KEY: opt(
    z
      .string()
      .trim()
      .regex(/^[a-f0-9]{32}$/, '32 caracteres hexadecimales'),
  ),
  /** avisar a IndexNow cuando se publica, edita o retira un inmueble (apagado por defecto). */
  INDEXNOW_ENABLED: bool(false),
  /** TLS directo (puerto 465). Por defecto: true solo si SMTP_PORT=465. */
  SMTP_SECURE: opt(z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1')),

  // --- Almacenamiento ---
  STORAGE_DRIVER: z.preprocess(blank, z.enum(['local', 's3']).default('local')),
  STORAGE_LOCAL_PATH: opt(z.string()),
  /** Prefijo público de las URLs del driver local (lo sirve GET /media/*). */
  STORAGE_PUBLIC_URL: z.preprocess(blank, z.string().default('/media')),
  /**
   * Secreto HMAC de las URLs firmadas de archivos privados (`/media/…?exp=&sig=`). Opcional:
   * si falta se deriva de BETTER_AUTH_SECRET. Rotarlo invalida las URLs firmadas vigentes.
   */
  MEDIA_URL_SECRET: opt(z.string().min(32, 'mínimo 32 caracteres')),
  S3_ENDPOINT: opt(z.string()),
  S3_REGION: opt(z.string()),
  S3_BUCKET: opt(z.string()),
  S3_ACCESS_KEY_ID: opt(z.string()),
  S3_SECRET_ACCESS_KEY: opt(z.string()),
  /** URL pública del bucket (CDN); si falta: <S3_ENDPOINT>/<S3_BUCKET>. */
  S3_PUBLIC_URL: opt(url),
  S3_FORCE_PATH_STYLE: bool(true),

  // --- Procesamiento de multimedia (servicio `media`; ajustes en config/constants.ts) ---
  /** Carpeta temporal del procesamiento (vacío = la del sistema; los compose fijan el volumen). */
  MEDIA_TMP_DIR: opt(z.string()),
  /**
   * días que se conserva el ARCHIVO de audio de los mensajes (notas de voz y audios, carpeta
   * privada `<tenant>/whatsapp/`); luego se borra y la transcripción (texto) se conserva. Solo
   * audios: nunca fotos ni documentos. 0 = no borrar nunca.
   */
  AUDIO_RETENTION_DAYS: z.coerce.number().int().min(0).max(3650).default(90),
  /**
   * Modelo ONNX del clasificador de contenido adulto. La imagen `media` lo trae y fija esta
   * variable (/opt/models/nsfw-384/model.onnx). Vacío o inexistente = sin clasificador: cada
   * foto/video nuevo queda `review` (lo aprueba la plataforma).
   */
  MODERATION_MODEL_PATH: opt(z.string()),
  /**
   * carpeta con las fuentes Plus Jakarta Sans (OFL 1.1) de los textos del video para estados
   * del copiloto. La imagen `media` las trae y fija esta variable (/opt/fonts). Vacía o sin las
   * fuentes = el video sale sin textos (solo fotos y logo).
   */
  MEDIA_FONTS_DIR: opt(z.string()),

  // --- Mapas: geocodificación y lugares cercanos (docs/arquitectura/INTEGRACIONES.md) ---
  /** false = /v1/geo/* responde vacío con `available: false` (el mapa sigue funcionando). E2E: false. */
  GEO_ENABLED: bool(true),
  /**
   * Proveedores por entorno. Producción (compose.yaml) usa el Photon PROPIO de la red interna para
   * los tres; desarrollo, por defecto, los servicios públicos (Photon, Nominatim, Overpass).
   */
  GEO_SEARCH_PROVIDER: z.preprocess(blank, z.enum(['photon', 'nominatim']).default('photon')),
  GEO_REVERSE_PROVIDER: z.preprocess(blank, z.enum(['nominatim', 'photon']).default('nominatim')),
  GEO_NEARBY_PROVIDER: z.preprocess(blank, z.enum(['overpass', 'photon']).default('overpass')),
  /** Photon público por defecto; en producción el propio (http://photon:2322). */
  GEO_PHOTON_URL: z.preprocess(blank, url.default('https://photon.komoot.io')),

  /**
   * buscador PROPIO del copiloto del equipo (SearXNG, red interna; producción:
   * http://searxng:8080). Vacío = la «Búsqueda en internet» se muestra «sin servicio».
   */
  SEARXNG_URL: opt(url),

  // --- Integraciones Wasi y Notion (respaldo global; cada inmobiliaria configura la suya) ---
  WASI_API_URL: opt(z.string()),
  WASI_ID_COMPANY: opt(z.string()),
  WASI_TOKEN: opt(z.string()),
  NOTION_TOKEN: opt(z.string()),
  NOTION_DATABASE_ID: opt(z.string()),
  /** Base de datos de Notion "Propietarios" (relacionada con el portafolio). */
  NOTION_OWNERS_DATABASE_ID: opt(z.string()),

  // --- Datos legales del operador (términos, política de datos y aviso de privacidad) ---
  LEGAL_COMPANY_NAME: opt(z.string().trim()),
  LEGAL_COMPANY_ID: opt(z.string().trim()),
  LEGAL_COMPANY_ADDRESS: opt(z.string().trim()),
  LEGAL_COMPANY_CITY: opt(z.string().trim()),
  LEGAL_COMPANY_JURISDICTION: opt(z.string().trim()),
  LEGAL_DATA_EMAIL: opt(z.string().trim()),
  LEGAL_COMPANY_PHONE: opt(z.string().trim()),
  /** `true` = el operador ya revisó los textos legales con su abogado (oculta la nota de plantilla). */
  LEGAL_REVIEWED: bool(false),
})

/** Configuración de la API: variables de entorno validadas + constantes (config/constants.ts). */
export type Env = z.infer<typeof envSchema> & Constants

/**
 * Variables que la API leía y ya no: las convertidas en constantes y las quitadas
 * (BUILD_SHA nadie la definía; BETTER_AUTH_URL = API_PUBLIC_URL; MODEL_* solo las usa el servicio
 * de IA; GEO_USER_AGENT y GEO_CONTACT_EMAIL nadie las definía). Si un `.env` las trae, el
 * arranque lo avisa para limpiarlo.
 */
const REMOVED_ENV_NAMES: ReadonlySet<string> = new Set([
  ...CONSTANT_NAMES,
  'BUILD_SHA',
  'BETTER_AUTH_URL',
  'MODEL_AGENT',
  'MODEL_UTILITY',
  'GEO_USER_AGENT',
  'GEO_CONTACT_EMAIL',
])

/** Variables del entorno que ya no se leen (para avisar en el log y limpiar el `.env`). */
export function retiredEnvKeys(source: Record<string, string | undefined> = process.env): string[] {
  return Object.keys(source)
    .filter((k) => REMOVED_ENV_NAMES.has(k))
    .sort()
}

export class EnvError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Variables de entorno inválidas:\n - ${issues.join('\n - ')}`)
    this.name = 'EnvError'
  }
}

/**
 * Valida el entorno; lanza `EnvError` con la lista de variables que fallan. Devuelve las
 * variables + las constantes; `constants` las cambia (solo pruebas y scripts de carga).
 */
export function loadEnv(
  source: Record<string, string | undefined> = process.env,
  constants: Partial<Constants> = {},
): Env {
  const result = envSchema.safeParse(resolveSecretFiles(source))
  if (!result.success) {
    throw new EnvError(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`))
  }
  const env: Env = {
    ...CONSTANTS,
    GEO_COUNTRY_CODES: [...CONSTANTS.GEO_COUNTRY_CODES],
    ...constants,
    ...result.data,
  }
  const windowIssue = previousAuthSecretIssue(env)
  if (windowIssue) throw new EnvError([windowIssue])
  const strict = env.STRICT_SECRETS ? strictSecretIssues(env) : []
  if (strict.length) throw new EnvError(strict)
  return env
}

/** Ventana máxima de BETTER_AUTH_SECRET_PREVIOUS (días). */
export const AUTH_SECRET_PREVIOUS_MAX_DAYS = 30

/** La ventana de rotación del secreto de auth debe tener fin y ser corta. */
function previousAuthSecretIssue(env: Env, now = Date.now()): string | null {
  if (env.BETTER_AUTH_SECRET_PREVIOUS.length === 0) return null
  const until = env.BETTER_AUTH_SECRET_PREVIOUS_UNTIL
  if (!until) {
    return 'BETTER_AUTH_SECRET_PREVIOUS_UNTIL: obligatoria con BETTER_AUTH_SECRET_PREVIOUS (fin de la ventana)'
  }
  if (Date.parse(until) - now > AUTH_SECRET_PREVIOUS_MAX_DAYS * 86_400_000) {
    return `BETTER_AUTH_SECRET_PREVIOUS_UNTIL: como mucho ${AUTH_SECRET_PREVIOUS_MAX_DAYS} días por delante`
  }
  return null
}

/**
 * Secretos anteriores de Better Auth vigentes ahora (distintos del actual), o [] si no hay
 * ventana o ya pasó. Solo para los códigos de recuperación (`auth/two-factor.ts`).
 */
export function activePreviousAuthSecrets(
  env: Pick<
    Env,
    'BETTER_AUTH_SECRET' | 'BETTER_AUTH_SECRET_PREVIOUS' | 'BETTER_AUTH_SECRET_PREVIOUS_UNTIL'
  >,
  now: Date,
): string[] {
  const until = env.BETTER_AUTH_SECRET_PREVIOUS_UNTIL
  if (!until || now.getTime() >= Date.parse(until)) return []
  return env.BETTER_AUTH_SECRET_PREVIOUS.filter((s) => s !== env.BETTER_AUTH_SECRET)
}

/** Integraciones opcionales: qué está configurado (para la UI, "no configurada"). */
export function integrationStatus(env: Env) {
  return {
    ai: Boolean(env.GOOGLE_API_KEY),
    evolution: Boolean(env.EVOLUTION_API_URL && env.EVOLUTION_API_KEY),
    meta: Boolean(env.META_APP_ID && env.META_APP_SECRET),
    twilio: Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN),
    stripe: Boolean(env.STRIPE_SECRET_KEY),
    smtp: Boolean(env.SMTP_HOST),
    s3: Boolean(env.S3_BUCKET && env.S3_ACCESS_KEY_ID),
    storage:
      env.STORAGE_DRIVER === 's3'
        ? Boolean(env.S3_BUCKET && env.S3_ACCESS_KEY_ID)
        : Boolean(env.STORAGE_LOCAL_PATH),
    wasi: Boolean(env.WASI_TOKEN),
    notion: Boolean(env.NOTION_TOKEN),
  }
}
