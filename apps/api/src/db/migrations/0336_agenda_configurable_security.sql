-- (ASISTENTE-CONFIGURABLE.md §7.4–7.5): seguridad de la agenda configurable.
--
-- 1. `visit_schedules` (horarios de visita por inmueble o proyecto): lee todo el equipo (también el
--    asistente, contexto `agent` de sistema); crean, editan y borran quienes editan propiedades
--    (`writers` = admin y asesor, igual que `properties:write`).
-- 2. `agenda_special_dates` (días cerrados y aperturas especiales): lee el equipo; edita solo el
--    administrador (como el horario del equipo de Configuración › General, `settings:manage`).
-- 3. Coherencia de tenant que la FK no ve: `properties.visit_schedule_id` apunta a un horario de la
--    MISMA inmobiliaria (SECURITY INVOKER: con app_user la consulta pasa por RLS).
-- 4. Sin acceso para app_public (portal) ni app_report: la agenda no es pública.
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.visit_schedules
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.agenda_special_dates
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.visit_schedules', 'members', 'writers', 'writers', 'writers');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.agenda_special_dates', 'members', 'admins', 'admins', 'admins');
--> statement-breakpoint
REVOKE ALL ON public.visit_schedules, public.agenda_special_dates FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.visit_schedules, public.agenda_special_dates FROM app_public, app_report;
--> statement-breakpoint
CREATE FUNCTION public.property_visit_schedule_tenant_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.visit_schedule_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.visit_schedules s
    WHERE s.id = NEW.visit_schedule_id AND s.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'properties: el horario de visitas no pertenece a esta inmobiliaria'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.property_visit_schedule_tenant_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER trg_properties_visit_schedule_tenant
BEFORE INSERT OR UPDATE OF tenant_id, visit_schedule_id ON public.properties
FOR EACH ROW EXECUTE FUNCTION public.property_visit_schedule_tenant_guard();
