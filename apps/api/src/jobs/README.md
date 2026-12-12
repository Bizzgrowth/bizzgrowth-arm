# jobs

Trabajos en segundo plano con pg-boss 12 (esquema `pgboss`, creado por la migración 0007 y usado
con el rol `app_admin`): pipeline de WhatsApp (`whatsapp-inbound`, `whatsapp-reply`), cron de
automatizaciones (`automations.ts`) y despachador del outbox (`outbox.ts`). Arranque: `startJobs(deps)` desde `src/index.ts` (`JOBS_ENABLED`).
Detalle, horarios y manejadores: `docs/arquitectura/INTEGRACIONES.md`.
Colas de multimedia (`media-image`, `media-video`, `media-queues.ts`): la API solo las crea y
encola; las consume el servicio `media` (`src/media-worker`, ver `docs/arquitectura/MULTIMEDIA.md`).
