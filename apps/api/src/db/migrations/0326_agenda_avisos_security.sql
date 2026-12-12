-- (ASISTENTE-CONFIGURABLE.md §7 y §8): "un cupo, una cita" en la base, RLS de la agenda
-- de los asesores y relleno de lo existente.
--
-- 1. `btree_gist` (extensión de confianza de PostgreSQL) para combinar `=` y `&&` en EXCLUDE.
-- 2. `appointments.visit_range` (visita) y `advisor_range` (visita + margen del asesor), fuera del
--    esquema Drizzle como las columnas de 0250: `timestamptz + interval` no es inmutable, así que
--    no pueden ser columnas generadas ni expresiones de la restricción; las llena un trigger
--    BEFORE INSERT/UPDATE (también si alguien intenta escribirlas a mano).
-- 3. Relleno de los rangos SIN tocar `updated_at` y, de las citas activas que YA se cruzan (mismo
--    asesor o mismo inmueble), se deja aplicada la más antigua y las demás quedan
--    `slot_enforced = false` (la migración no cancela nada); por cada una FUTURA se abre una
--    escalación alta para que el equipo decida. Quita y restaura FORCE dentro de la transacción
--    del migrador (patrón de 0252: el dueño no ve filas con RLS forzada).
-- 4. Restricciones EXCLUDE por asesor y por inmueble sobre las citas activas. Los NULL (sin
--    asesor o sin inmueble) no chocan. Dos solicitudes simultáneas → la segunda recibe 23P01 y
--    la API responde "cupo ocupado" con alternativas.
-- 5. `advisor_availability` / `advisor_blocks`: lee todo el equipo (también el asistente, rol
--    `agent` de sistema); escribe el administrador o el propio asesor (perfil); coherencia de
--    tenant del asesor; sin acceso de app_public ni app_report.
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
--> statement-breakpoint
ALTER TABLE public.appointments ADD COLUMN visit_range tstzrange, ADD COLUMN advisor_range tstzrange;
--> statement-breakpoint
CREATE FUNCTION public.appointments_slot_ranges() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.visit_range := tstzrange(
    NEW.scheduled_at, NEW.scheduled_at + make_interval(mins => NEW.duration_minutes), '[)');
  NEW.advisor_range := tstzrange(
    NEW.scheduled_at,
    NEW.scheduled_at + make_interval(mins => NEW.duration_minutes + NEW.buffer_minutes), '[)');
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointments_slot_ranges() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER trg_appointments_slot_ranges
BEFORE INSERT OR UPDATE OF scheduled_at, duration_minutes, buffer_minutes, visit_range, advisor_range
ON public.appointments
FOR EACH ROW EXECUTE FUNCTION public.appointments_slot_ranges();
--> statement-breakpoint

-- Relleno (sin `updated_at`, con FORCE quitado solo dentro de la migración).
ALTER TABLE public.appointments NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.escalations NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.tenants NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.appointments DISABLE TRIGGER set_updated_at;
--> statement-breakpoint
UPDATE public.appointments SET duration_minutes = duration_minutes;
--> statement-breakpoint
UPDATE public.appointments a
SET slot_enforced = false
WHERE a.status IN ('scheduled', 'confirmed', 'pending_approval')
  AND EXISTS (
    SELECT 1 FROM public.appointments b
    WHERE b.tenant_id = a.tenant_id
      AND b.id <> a.id
      AND b.status IN ('scheduled', 'confirmed', 'pending_approval')
      AND (b.created_at, b.id) < (a.created_at, a.id)
      AND (
        (b.assigned_to = a.assigned_to AND b.advisor_range && a.advisor_range)
        OR (b.property_id = a.property_id AND b.visit_range && a.visit_range)
      )
  );
--> statement-breakpoint
ALTER TABLE public.appointments ENABLE TRIGGER set_updated_at;
--> statement-breakpoint
INSERT INTO public.escalations (tenant_id, lead_id, property_id, reason, reason_detail, priority, status, origin)
SELECT a.tenant_id, a.lead_id, a.property_id, 'complex_question',
  'La visita del ' || to_char(a.scheduled_at AT TIME ZONE coalesce(
    nullif(t.settings ->> 'timezone', ''), 'America/Bogota'), 'YYYY-MM-DD HH24:MI')
  || ' se cruza con otra cita del mismo asesor o del mismo inmueble (agendadas antes de la regla'
  || ' "un cupo, una cita"). Decidan cuál se mantiene y reprogramen la otra.',
  'high', 'open', 'automatic'
FROM public.appointments a
JOIN public.tenants t ON t.id = a.tenant_id
WHERE NOT a.slot_enforced
  AND a.status IN ('scheduled', 'confirmed', 'pending_approval')
  AND a.scheduled_at > now()
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE public.tenants FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.escalations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.appointments FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.appointments ADD CONSTRAINT appointments_advisor_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, assigned_to WITH =, advisor_range WITH &&)
  WHERE (status IN ('scheduled', 'confirmed', 'pending_approval') AND slot_enforced);
--> statement-breakpoint
ALTER TABLE public.appointments ADD CONSTRAINT appointments_property_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, property_id WITH =, visit_range WITH &&)
  WHERE (status IN ('scheduled', 'confirmed', 'pending_approval') AND slot_enforced);
--> statement-breakpoint
-- Job de recordatorios: citas activas por tenant y fecha sin recordatorio de 24 h.
CREATE INDEX idx_appointments_reminder_24h ON public.appointments (tenant_id, scheduled_at)
  WHERE status IN ('scheduled', 'confirmed') AND NOT reminder_24h_sent;
--> statement-breakpoint

-- Agenda de los asesores.
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.advisor_availability
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.advisor_availability', 'members', 'none', 'none', 'none');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.advisor_blocks', 'members', 'none', 'none', 'none');
--> statement-breakpoint
GRANT INSERT, UPDATE, DELETE ON public.advisor_availability, public.advisor_blocks TO app_user;
--> statement-breakpoint
CREATE POLICY advisor_availability_app_insert ON public.advisor_availability FOR INSERT TO app_user
WITH CHECK (tenant_id = (SELECT public.app_tenant_id())
  AND ((SELECT public.app_is_admin())
    OR (user_id = (SELECT public.app_user_id()) AND (SELECT public.app_can_write()))));
--> statement-breakpoint
CREATE POLICY advisor_availability_app_update ON public.advisor_availability FOR UPDATE TO app_user
USING (tenant_id = (SELECT public.app_tenant_id())
  AND ((SELECT public.app_is_admin())
    OR (user_id = (SELECT public.app_user_id()) AND (SELECT public.app_can_write()))))
WITH CHECK (tenant_id = (SELECT public.app_tenant_id())
  AND ((SELECT public.app_is_admin())
    OR (user_id = (SELECT public.app_user_id()) AND (SELECT public.app_can_write()))));
--> statement-breakpoint
CREATE POLICY advisor_availability_app_delete ON public.advisor_availability FOR DELETE TO app_user
USING (tenant_id = (SELECT public.app_tenant_id())
  AND ((SELECT public.app_is_admin())
    OR (user_id = (SELECT public.app_user_id()) AND (SELECT public.app_can_write()))));
--> statement-breakpoint
CREATE POLICY advisor_blocks_app_insert ON public.advisor_blocks FOR INSERT TO app_user
WITH CHECK (tenant_id = (SELECT public.app_tenant_id())
  AND ((SELECT public.app_is_admin())
    OR (user_id = (SELECT public.app_user_id()) AND (SELECT public.app_can_write()))));
--> statement-breakpoint
CREATE POLICY advisor_blocks_app_update ON public.advisor_blocks FOR UPDATE TO app_user
USING (tenant_id = (SELECT public.app_tenant_id())
  AND ((SELECT public.app_is_admin())
    OR (user_id = (SELECT public.app_user_id()) AND (SELECT public.app_can_write()))))
WITH CHECK (tenant_id = (SELECT public.app_tenant_id())
  AND ((SELECT public.app_is_admin())
    OR (user_id = (SELECT public.app_user_id()) AND (SELECT public.app_can_write()))));
--> statement-breakpoint
CREATE POLICY advisor_blocks_app_delete ON public.advisor_blocks FOR DELETE TO app_user
USING (tenant_id = (SELECT public.app_tenant_id())
  AND ((SELECT public.app_is_admin())
    OR (user_id = (SELECT public.app_user_id()) AND (SELECT public.app_can_write()))));
--> statement-breakpoint
REVOKE ALL ON public.advisor_availability, public.advisor_blocks FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.advisor_availability, public.advisor_blocks FROM app_public, app_report;
--> statement-breakpoint
-- Coherencia de tenant que la FK no ve: el asesor es de la misma inmobiliaria (SECURITY INVOKER:
-- con app_user la consulta pasa por RLS y solo ve los usuarios del tenant del contexto).
CREATE FUNCTION public.advisor_agenda_tenant_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = NEW.user_id AND u.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION '%: el asesor no pertenece a esta inmobiliaria', TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.advisor_agenda_tenant_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER trg_advisor_availability_tenant BEFORE INSERT OR UPDATE OF tenant_id, user_id
ON public.advisor_availability FOR EACH ROW EXECUTE FUNCTION public.advisor_agenda_tenant_guard();
--> statement-breakpoint
CREATE TRIGGER trg_advisor_blocks_tenant BEFORE INSERT OR UPDATE OF tenant_id, user_id
ON public.advisor_blocks FOR EACH ROW EXECUTE FUNCTION public.advisor_agenda_tenant_guard();
