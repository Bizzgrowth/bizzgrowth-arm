-- Se retira el módulo de consignaciones. Wasi y Notion SIGUEN como integraciones.
-- DROP TABLE se lleva sus políticas RLS, privilegios, índices y claves foráneas; ninguna otra
-- tabla depende de `consignments`. Idempotente: sirve en bases nuevas, en las que ya no la tienen
-- y en las que corrieron una versión anterior de esta tarea que estrechó el CHECK de
-- `integration_settings.kind` (sin wasi/notion): se restaura con los 8 tipos. No borra filas.
DROP TABLE IF EXISTS "consignments" CASCADE;--> statement-breakpoint
ALTER TABLE "integration_settings" DROP CONSTRAINT IF EXISTS "integration_settings_kind_check";--> statement-breakpoint
ALTER TABLE "integration_settings" ADD CONSTRAINT "integration_settings_kind_check" CHECK (kind IN ('wasi', 'notion', 'stripe', 'email', 'google_ai', 'openai', 'twilio', 'meta_app'));
