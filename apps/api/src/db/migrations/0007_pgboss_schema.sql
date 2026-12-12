-- Esquema de pg-boss (colas, buffers y cron de integraciones, src/jobs).
-- pg-boss se conecta como app_admin y crea/migra SUS tablas dentro de este esquema
-- (createSchema=false en el constructor). El esquema lo crea inmo_owner (dueño de la base:
-- no es miembro de app_admin, por eso no se usa AUTHORIZATION app_admin) y concede a app_admin
-- USAGE + CREATE: las tablas, funciones y tipos de pg-boss quedan a nombre de app_admin.
-- app_user, app_report y app_public no tienen acceso.
CREATE SCHEMA IF NOT EXISTS pgboss;
--> statement-breakpoint
REVOKE ALL ON SCHEMA pgboss FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE, CREATE ON SCHEMA pgboss TO app_admin;
--> statement-breakpoint
-- Despacho del outbox: pendientes vivos (ni procesados ni en dead-letter).
CREATE INDEX IF NOT EXISTS idx_outbox_dispatch ON public.outbox_events (available_at)
  WHERE processed_at IS NULL AND dead_at IS NULL;
--> statement-breakpoint
-- Notificación inmediata al worker cuando se inserta un evento (LISTEN outbox_events).
-- El payload es vacío: el worker relee la tabla (no se filtra información por NOTIFY).
CREATE FUNCTION public.outbox_notify() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $fn$
BEGIN
  PERFORM pg_notify('outbox_events', '');
  RETURN NULL;
END;
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.outbox_notify() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER trg_outbox_notify AFTER INSERT ON public.outbox_events
FOR EACH STATEMENT EXECUTE FUNCTION public.outbox_notify();
