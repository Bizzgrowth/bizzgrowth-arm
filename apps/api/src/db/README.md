# db

Acceso a PostgreSQL 18 (Drizzle ORM + postgres.js). Detalle completo en
`docs/arquitectura/BASE-DE-DATOS.md`.

| Archivo / carpeta           | Qué es                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------- |
| `client.ts`                 | Pools postgres.js + Drizzle (`createDb`), tipos `Db`/`Tx`                             |
| `tenant.ts`                 | `withTenant(appDb, ctx, fn)` (app_user + RLS) y `withSystem(adminDb, fn)` (app_admin) |
| `schema/`                   | Esquema Drizzle por dominio; valores de los CHECK en `@inmobiliaria/contracts` (enums)|
| `migrations/`               | SQL versionado (drizzle-kit) + migraciones personalizadas (funciones, RLS)            |
| `migrator.ts`, `migrate.ts` | Runner: bootstrap de roles/extensiones + migraciones como `inmo_owner`                |
| `ops/`                      | Operaciones transversales: registro de tenant, consulta de reportes, catálogo público |
| `seed/`                     | Datos de desarrollo idempotentes (ver `seed/README.md`)                               |
| `test/`                     | Setup global de Vitest (base `inmobiliaria_test`) y utilidades                        |

Comandos (workspace `apps/api` o raíz): `npm run db:generate`, `npm run db:migrate`,
`npm run db:seed`. Pruebas: `npx vitest run src/db` (en `apps/api`).
