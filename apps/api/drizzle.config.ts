import { defineConfig } from 'drizzle-kit'

// `npm run db:generate` solo compara el esquema TS con los snapshots: no se conecta a la base.
// Las migraciones se aplican con `npm run db:migrate` (src/db/migrate.ts), nunca con
// `drizzle-kit migrate/push`, porque el runner además prepara roles y permisos.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema/index.ts',
  out: './src/db/migrations',
  schemaFilter: ['public', 'auth'],
  strict: true,
  verbose: true,
  dbCredentials: { url: process.env.DATABASE_OWNER_URL ?? '' },
})
