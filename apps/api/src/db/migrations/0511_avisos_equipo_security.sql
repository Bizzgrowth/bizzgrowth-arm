-- Personalizada: seguridad de lo creado en 0510 (avisos al equipo).
--
-- 1. team_report_settings: la lee cualquier rol del tenant (el reporte de demanda usa su umbral;
--    solo guarda ids de destinos, nunca números ni correos) y solo el administrador la escribe (Configuración ›
--    Notificaciones, `settings:manage`); nadie la borra (se apaga). El trabajo programado la lee
--    como sistema (app_admin).
-- 2. team_report_sends: registro de lo enviado (no repetir); lo escribe solo el sistema
--    (app_admin); el administrador lo lee (último resumen enviado).
-- 3. assistant_property_searches: búsquedas del Empleado IA (criterios estructurados, sin datos
--    personales). La escribe la pasarela del bot (app_user con rol de escritura); la leen todos
--    los roles del tenant (el reporte de demanda va en el tablero, `dashboard:read`); solo el
--    administrador borra; nadie la actualiza.
-- 4. lead_signals: señales de interés que marca la IA; las escribe la pasarela (escritores), las
--    lee cualquier rol del tenant; nadie las actualiza; borra el administrador.
-- Sin acceso de app_public/app_report. Coherencia de tenant del lead y de la conversación.
SELECT public.apply_tenant_rls('public.team_report_settings', 'members', 'admins', 'admins', 'none');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.team_report_sends', 'admins', 'none', 'none', 'none');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.assistant_property_searches', 'members', 'writers', 'none', 'admins');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.lead_signals', 'members', 'writers', 'none', 'admins');
--> statement-breakpoint
REVOKE ALL ON public.team_report_settings, public.team_report_sends, public.assistant_property_searches, public.lead_signals FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.team_report_settings, public.team_report_sends, public.assistant_property_searches, public.lead_signals FROM app_public, app_report;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.team_report_settings FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
CREATE FUNCTION public.team_reports_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_TABLE_NAME = 'lead_signals' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.leads l WHERE l.id = NEW.lead_id AND l.tenant_id = NEW.tenant_id
    ) THEN
      RAISE EXCEPTION 'lead_signals: el lead no pertenece al tenant' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.conversation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.conversations c WHERE c.id = NEW.conversation_id AND c.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'assistant_property_searches: la conversación no pertenece al tenant' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_lead_signals_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, lead_id ON public.lead_signals
FOR EACH ROW EXECUTE FUNCTION public.team_reports_same_tenant();
--> statement-breakpoint
CREATE TRIGGER trg_assistant_property_searches_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, conversation_id ON public.assistant_property_searches
FOR EACH ROW EXECUTE FUNCTION public.team_reports_same_tenant();
