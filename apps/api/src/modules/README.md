# modules

Un directorio por dominio de negocio. Módulo de referencia: `properties/` (copiar su forma).
Cada módulo: `routes.ts` (Hono + `validate()` con los contratos de `packages/contracts` +
permisos), `service.ts` (reglas de negocio, transacción con RLS vía `scope.db`, auditoría,
eventos SSE), `repo.ts` (solo Drizzle), `mappers.ts` (fila → contrato) y `*.int.test.ts`.
Guía completa: `docs/arquitectura/API.md`.
