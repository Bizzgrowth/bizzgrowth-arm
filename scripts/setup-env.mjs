#!/usr/bin/env node
/**
 * Prepara los `.env` en una máquina nueva (después de clonar el repo).
 *
 * Los `.env` no se versionan. Este script los crea a partir de los `.env.example` con secretos
 * aleatorios NUEVOS y coherentes entre archivos (contraseñas de los roles de PostgreSQL, token
 * interno de la IA, clave de servicio…). Nunca sobrescribe un `.env` que ya exista (usa --force
 * para regenerarlo; ojo: con una base ya creada, cambiar las contraseñas de los roles rompe la
 * conexión → borra el volumen `pgdata` o conserva el `.env` anterior).
 *
 * Uso:
 *   npm run setup:env                                          # DESARROLLO (compose.dev.yaml)
 *   npm run setup:env -- --produccion --dominio=arm.tu-dominio.com   # SERVIDOR (compose.yaml)
 *   (o: node scripts/setup-env.mjs [--force] [--produccion --dominio=<dominio>])
 *
 * Las credenciales de proveedores (IA, WhatsApp, correo…) quedan vacías: la clave de la IA se
 * pone en el panel (consola de plataforma › IA); el resto, en los `.env` o en el panel.
 * En producción, después hay que pasar los secretos a archivos de Docker:
 *   sudo scripts/secretos-a-docker.sh
 */
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const force = process.argv.includes('--force')
const prod = process.argv.includes('--produccion')
const dominio = (process.argv.find((a) => a.startsWith('--dominio=')) ?? '')
  .slice('--dominio='.length)
  .trim()
  .toLowerCase()
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '')
if (prod && !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(dominio)) {
  console.error('Producción: indica el dominio, p. ej. --produccion --dominio=arm.tu-dominio.com')
  process.exit(1)
}
const hex = (bytes) => randomBytes(bytes).toString('hex')

const db = {
  user: 'inmobiliaria',
  name: 'inmobiliaria',
  superPassword: hex(16),
  ownerPassword: hex(16),
  appUserPassword: hex(16),
  appAdminPassword: hex(16),
  appMediaPassword: hex(16),
}
const aiToken = hex(32)
const serviceKey = hex(32)
// Evolution (WhatsApp por QR): su clave global (la misma en la API) y la contraseña de su base.
// En desarrollo, EVOLUTION_API_KEY de infra/docker/.env (la de compose.yaml) queda vacía a
// propósito: con ella y sin el perfil, la API creería que hay Evolution. En producción se llena
// y se activa el perfil `evolution` (COMPOSE_PROFILES).
const evolutionKey = hex(32)
const local = (user, pass) =>
  `postgres://${user}:${pass}@${prod ? 'db:5432' : '127.0.0.1:5440'}/${db.name}`

/** Valores por archivo (los demás se quedan como en el .env.example). */
const FILES = {
  'infra/docker/.env': {
    POSTGRES_USER: db.user,
    POSTGRES_PASSWORD: db.superPassword,
    POSTGRES_DB: db.name,
    INMO_OWNER_PASSWORD: db.ownerPassword,
    APP_USER_PASSWORD: db.appUserPassword,
    APP_ADMIN_PASSWORD: db.appAdminPassword,
    APP_MEDIA_PASSWORD: db.appMediaPassword,
    // Redis propio (el compose arma el REDIS_URL de la API con ella).
    REDIS_PASSWORD: hex(32),
    EVOLUTION_DB_PASSWORD: hex(24),
    // `secret_key` del buscador propio del copiloto (servicio `searxng`).
    SEARXNG_SECRET: hex(32),
    EVOLUTION_AUTHENTICATION_API_KEY: evolutionKey,
    WEB_PORT: '8090',
    IMAGE_TAG: 'local',
  },
  // En Docker, compose sobrescribe las URLs de BD con el host `db`; estas sirven para correr
  // migraciones/tests desde el host (puerto 5440).
  'apps/api/.env': {
    DATABASE_URL: local('app_user', db.appUserPassword),
    DATABASE_ADMIN_URL: local('app_admin', db.appAdminPassword),
    DATABASE_MEDIA_URL: local('app_media', db.appMediaPassword),
    DATABASE_OWNER_URL: local('inmo_owner', db.ownerPassword),
    DATABASE_SUPERUSER_URL: local(db.user, db.superPassword),
    BETTER_AUTH_SECRET: hex(32),
    APP_ENCRYPTION_KEY: hex(32),
    PUBLIC_APP_URL: 'http://localhost:5180',
    API_PUBLIC_URL: 'http://localhost:5180/api',
    AI_SERVICE_URL: 'http://127.0.0.1:4200',
    AI_INTERNAL_TOKEN: aiToken,
    API_SERVICE_KEY: serviceKey,
    NODE_ENV: 'development',
    PORT: '4100',
    LOG_LEVEL: 'debug',
    TRUST_PROXY: 'true',
    BETTER_AUTH_TRUSTED_ORIGINS: 'http://127.0.0.1:5180,http://localhost:5181,http://127.0.0.1:5181',
    STORAGE_DRIVER: 'local',
    STORAGE_PUBLIC_URL: '/media',
    WEB_INTERNAL_URL: 'http://web:5180/index.html',
    // Sin EVOLUTION_API_URL no cuenta como configurado: se activa al encender el perfil.
    EVOLUTION_API_KEY: evolutionKey,
  },
  'apps/ai/.env': {
    AI_INTERNAL_TOKEN: aiToken,
    API_SERVICE_KEY: serviceKey,
    API_INTERNAL_URL: 'http://127.0.0.1:4100',
    LOG_LEVEL: 'info',
  },
  'apps/web/.env': {
    VITE_API_PROXY_TARGET: 'http://localhost:4100',
  },
}

if (prod) {
  Object.assign(FILES['infra/docker/.env'], {
    DOMINIO: dominio,
    PUBLIC_SITE_URL: `https://${dominio}`,
    // WhatsApp por QR con el Evolution incluido (servicios `evolution` y `evolution-db`).
    COMPOSE_PROFILES: 'evolution',
    EVOLUTION_API_KEY: evolutionKey,
    EVOLUTION_AUTHENTICATION_API_KEY: '',
  })
  Object.assign(FILES['apps/api/.env'], {
    NODE_ENV: 'production',
    LOG_LEVEL: 'info',
    PUBLIC_APP_URL: `https://${dominio}`,
    API_PUBLIC_URL: `https://${dominio}/api`,
    BETTER_AUTH_TRUSTED_ORIGINS: '',
    WEB_INTERNAL_URL: '',
    AI_SERVICE_URL: 'http://ai:4200',
    MEDIA_URL_SECRET: hex(32),
    META_WEBHOOK_VERIFY_TOKEN: hex(16),
    EVOLUTION_API_KEY: '',
  })
  FILES['apps/ai/.env'].API_INTERNAL_URL = 'http://api:4100'
  delete FILES['apps/web/.env']
}

for (const [rel, values] of Object.entries(FILES)) {
  const target = path.join(ROOT, rel)
  if (existsSync(target) && !force) {
    console.log(`= ${rel} ya existe (no se toca; --force para regenerar)`)
    continue
  }
  const example = readFileSync(`${target}.example`, 'utf8')
  const pending = new Map(Object.entries(values))
  const lines = example.split('\n').map((line) => {
    const m = /^([A-Z0-9_]+)=/.exec(line)
    if (!m || !pending.has(m[1])) return line
    const value = pending.get(m[1])
    pending.delete(m[1])
    return `${m[1]}=${value}`
  })
  for (const [k, v] of pending) lines.push(`${k}=${v}`)
  writeFileSync(target, lines.join('\n'), { mode: 0o600 })
  console.log(`+ ${rel} creado`)
}
if (prod) {
  console.log(`Listo. Siguiente: sudo scripts/secretos-a-docker.sh && docker compose -f infra/docker/compose.yaml up -d --build
(el dominio ${dominio} debe apuntar a la IP de este servidor). Guía: README, «Despliegue en tu servidor».`)
} else {
  console.log(`Listo. Siguiente: docker compose -f infra/docker/compose.dev.yaml up -d --build && npm run dev:seed
Credenciales de proveedores (IA, WhatsApp, correo…): se ponen en el panel o en los .env si se usan.`)
}
