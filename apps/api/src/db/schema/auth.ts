import {
  boolean,
  index,
  integer,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'

/**
 * Tablas núcleo de Better Auth 1.7 en el esquema Postgres `auth`.
 * Generadas con el generador oficial del adaptador Drizzle
 * (`@better-auth/drizzle-adapter`, provider 'pg', schemaName 'auth',
 * `advanced.database.generateId: 'uuid'`) y ajustadas a TIMESTAMPTZ (regla del proyecto;
 * el adaptador trabaja con objetos Date, el tipo con zona es compatible).
 *
 * Configuración que debe usar la API (F4a):
 *   drizzleAdapter(db, { provider: 'pg', schema: { user, session, account, verification } })
 *   advanced: { database: { generateId: 'uuid' } }
 *   emailAndPassword: { enabled: true, password: { hash: hashPassword, verify: verifyPassword } }
 * Plugins que agreguen columnas/tablas requieren una migración nueva.
 *
 * Solo `app_admin` tiene acceso a este esquema (ver BASE-DE-DATOS.md).
 */
export const authSchema = pgSchema('auth')

const tz = { withTimezone: true } as const

export const user = authSchema.table('user', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  /** Plugin `twoFactor` de Better Auth: TOTP activo (tras verificar el primer código). */
  twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
  /** Preferencia: correo al iniciar sesión desde un dispositivo nuevo (ASVS 6.3.7). */
  notifyNewSignIn: boolean('notify_new_sign_in').notNull().default(true),
  createdAt: timestamp('created_at', tz).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', tz)
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
})

export const session = authSchema.table(
  'session',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    expiresAt: timestamp('expires_at', tz).notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', tz)
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (t) => [index('session_userId_idx').on(t.userId)],
)

export const account = authSchema.table(
  'account',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', tz),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', tz),
    scope: text('scope'),
    /** Hash argon2id (`src/lib/password.ts`) para el proveedor 'credential'. */
    password: text('password'),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', tz)
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [index('account_userId_idx').on(t.userId)],
)

export const verification = authSchema.table(
  'verification',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', tz).notNull(),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', tz)
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [index('verification_identifier_idx').on(t.identifier)],
)

/**
 * Plugin `twoFactor` (TOTP). `secret` cifrado por Better Auth con BETTER_AUTH_SECRET;
 * `backup_codes` = JSON con el HMAC-SHA-256 de cada código de recuperación (nunca en claro,
 * ver `src/auth/two-factor.ts`). Bloqueo por intentos fallidos propio del plugin.
 */
export const twoFactor = authSchema.table(
  'two_factor',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    secret: text('secret').notNull(),
    backupCodes: text('backup_codes').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    verified: boolean('verified').notNull().default(true),
    failedVerificationCount: integer('failed_verification_count').notNull().default(0),
    lockedUntil: timestamp('locked_until', tz),
  },
  (t) => [index('two_factor_user_id_idx').on(t.userId)],
)

/**
 * Contadores de intentos fallidos de inicio de sesión con bloqueo progresivo
 * (`src/auth/login-throttle.ts`). Claves: `acct:<correo>` (exista o no la cuenta, para no
 * revelar existencia) e `ip:<ip>`. Se borran al iniciar sesión o restablecer la contraseña.
 */
export const loginThrottle = authSchema.table(
  'login_throttle',
  {
    key: text('key').primaryKey(),
    failures: integer('failures').notNull().default(0),
    lockedUntil: timestamp('locked_until', tz),
    lastFailureAt: timestamp('last_failure_at', tz).notNull().defaultNow(),
    /** Último aviso por correo del bloqueo (como mucho uno por hora). */
    notifiedAt: timestamp('notified_at', tz),
  },
  (t) => [index('login_throttle_last_failure_idx').on(t.lastFailureAt)],
)

/**
 * Registro de eventos de acceso (ISO 27001 A.8.15, ASVS V16): éxito y fallo de inicio de
 * sesión, bloqueos, 2FA, cambios/restablecimientos de contraseña, sesiones revocadas.
 * Nunca guarda contraseñas, códigos ni tokens. `email` = el correo escrito (puede no existir).
 */
export const authEvent = authSchema.table(
  'auth_event',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
    type: text('type').notNull(),
    success: boolean('success').notNull(),
    userId: uuid('user_id').references(() => user.id, { onDelete: 'set null' }),
    tenantId: uuid('tenant_id'),
    email: text('email'),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    /** Motivo interno (p. ej. `bad_password`, `unknown_user`, `disabled`); nunca se muestra. */
    reason: text('reason'),
  },
  (t) => [
    index('auth_event_user_created_idx').on(t.userId, t.createdAt),
    index('auth_event_email_created_idx').on(t.email, t.createdAt),
    index('auth_event_created_idx').on(t.createdAt),
  ],
)

/** Dispositivos ya vistos por usuario (hash del user-agent) para el aviso de "nuevo dispositivo". */
export const knownDevice = authSchema.table(
  'known_device',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    deviceHash: text('device_hash').notNull(),
    firstSeenAt: timestamp('first_seen_at', tz).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', tz).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.deviceHash] })],
)
