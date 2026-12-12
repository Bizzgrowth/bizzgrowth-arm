# middleware

Middleware de Hono transversales: request-id, IP del cliente, log de peticiones, errores
uniformes (incluye traducción de errores de PostgreSQL), rate limit (token bucket), límite de
cuerpo, validación Zod (`validate`), sesión (`requireAuth`), roles/permisos y `readOnlyGuard`.
Ver `docs/arquitectura/API.md`.
