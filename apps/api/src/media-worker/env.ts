import { z } from 'zod'
import { MEDIA_CONSTANTS, type MediaConstants } from '../config/constants'
import { EnvError, envSchema } from '../config/env'
import { resolveSecretFiles } from '../config/secret-files'

/**
 * Entorno PROPIO del servicio `media` (SEC-14). Solo lo que el worker usa: la base con su
 * rol (`app_media`), el almacenamiento, la carpeta temporal, el modelo de moderación y el log.
 * Nada de secretos de auth, cifrado, IA, Stripe, Meta ni correo. Las reglas de cada variable son
 * las mismas de `config/env.ts` (se reutilizan). Los ajustes de conversión, límites y moderación
 * son constantes (`MEDIA_CONSTANTS` en config/constants.ts).
 */
export const mediaEnvSchema = envSchema
  .pick({
    NODE_ENV: true,
    LOG_LEVEL: true,
    // Almacenamiento (local o S3) y prefijo de sus URLs.
    STORAGE_DRIVER: true,
    STORAGE_LOCAL_PATH: true,
    STORAGE_PUBLIC_URL: true,
    S3_ENDPOINT: true,
    S3_REGION: true,
    S3_BUCKET: true,
    S3_ACCESS_KEY_ID: true,
    S3_SECRET_ACCESS_KEY: true,
    S3_PUBLIC_URL: true,
    S3_FORCE_PATH_STYLE: true,
    // Temporales (los compose los ponen en el volumen) y modelo de moderación (la imagen).
    MEDIA_TMP_DIR: true,
    MODERATION_MODEL_PATH: true,
    // fuentes de los textos del video para estados (la imagen las trae en /opt/fonts).
    MEDIA_FONTS_DIR: true,
  })
  .extend({
    /** Rol `app_media` (migración 0130): solo multimedia y sus colas. Obligatoria. */
    DATABASE_MEDIA_URL: z.string().min(1),
  })

export type MediaEnv = z.infer<typeof mediaEnvSchema> & MediaConstants

/**
 * Valida el entorno del worker; lanza `EnvError` con la lista de variables que fallan. Devuelve
 * las variables + las constantes de media; `constants` las cambia (solo pruebas).
 */
export function loadMediaEnv(
  source: Record<string, string | undefined> = process.env,
  constants: Partial<MediaConstants> = {},
): MediaEnv {
  const result = mediaEnvSchema.safeParse(resolveSecretFiles(source))
  if (!result.success) {
    throw new EnvError(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`))
  }
  return { ...MEDIA_CONSTANTS, ...constants, ...result.data }
}
