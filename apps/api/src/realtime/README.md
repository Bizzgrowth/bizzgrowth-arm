# realtime

SSE (`GET /v1/events`) alimentado por PostgreSQL `LISTEN/NOTIFY` con un canal por tenant.
Emitir con `publishEvent(tx, tenantId, type, data)` dentro de la transacción del cambio.
Tipos de evento: `packages/contracts/src/realtime.ts`.
