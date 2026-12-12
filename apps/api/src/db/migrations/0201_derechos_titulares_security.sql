-- derechos de los titulares (Ley 1581 arts. 8, 14 y 15). Seguridad de lo creado en 0200.
--
-- 1. data_subject_requests (consultas y reclamos de los titulares): cualquier rol del tenant la
--    lee (la leyenda "reclamo en trámite" se ve en el panel), admin/agent la registran y la
--    cierran (writers), nadie la borra (queda como prueba del trámite; cae con el tenant).
--    app_report y app_public: nada.
-- 2. Supresión de datos (solo admin, POST /v1/leads/:id/suppress), en la MISMA transacción RLS:
--    - consent_records: la evidencia sigue siendo de SOLO INSERCIÓN, con UNA excepción: un
--      administrador puede ANONIMIZAR la IP y el navegador del titular (ponerlos en NULL sin
--      tocar ninguna otra columna). El trigger de guarda rechaza cualquier otro cambio.
--    - monitor_process_logs, pending_messages y notification_logs (trazas con el teléfono o el
--      texto del cliente): el administrador puede borrar las de su inmobiliaria.
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.data_subject_requests
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
-- Las FK no pasan por RLS: sin esta comprobación se podría colgar una solicitud de un lead o de
-- una escalación de OTRO tenant. SECURITY INVOKER: con app_user las consultas pasan por RLS.
CREATE FUNCTION public.data_subject_requests_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.lead_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.leads l WHERE l.id = NEW.lead_id AND l.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'data_subject_requests: el lead no pertenece al tenant' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.escalation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.escalations e WHERE e.id = NEW.escalation_id AND e.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'data_subject_requests: la escalación no pertenece al tenant' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER data_subject_requests_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, lead_id, escalation_id
ON public.data_subject_requests FOR EACH ROW EXECUTE FUNCTION public.data_subject_requests_same_tenant();
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.data_subject_requests', 'members', 'writers', 'writers', 'none');
--> statement-breakpoint
REVOKE ALL ON public.data_subject_requests FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.data_subject_requests FROM app_public, app_report;
--> statement-breakpoint
COMMENT ON TABLE public.data_subject_requests IS 'Consultas y reclamos de los titulares (Ley 1581 arts. 14-15): fecha de recibo, vencimiento en días hábiles, estado y respuesta. Sin borrado.';
--> statement-breakpoint
-- Guarda de consent_records: solo inserción, salvo la anonimización (ip/user_agent → NULL) y el
-- borrado en cascada al eliminar un tenant (lo ejecuta la FK: profundidad de trigger > 1).
CREATE OR REPLACE FUNCTION public.consent_records_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.ip IS NULL AND NEW.user_agent IS NULL
     AND (to_jsonb(NEW) - 'ip' - 'user_agent') = (to_jsonb(OLD) - 'ip' - 'user_agent') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'consent_records es de solo inserción (%)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE POLICY consent_records_app_anonymize ON public.consent_records FOR UPDATE TO app_user
USING (tenant_id = (SELECT public.app_tenant_id()) AND (SELECT public.app_is_admin()))
WITH CHECK (tenant_id = (SELECT public.app_tenant_id()) AND (SELECT public.app_is_admin()));
--> statement-breakpoint
GRANT UPDATE (ip, user_agent) ON public.consent_records TO app_user;
--> statement-breakpoint
CREATE POLICY monitor_process_logs_app_suppress ON public.monitor_process_logs FOR DELETE TO app_user
USING (tenant_id = (SELECT public.app_tenant_id()) AND (SELECT public.app_is_admin()));
--> statement-breakpoint
GRANT DELETE ON public.monitor_process_logs TO app_user;
--> statement-breakpoint
CREATE POLICY pending_messages_app_suppress ON public.pending_messages FOR DELETE TO app_user
USING (tenant_id = (SELECT public.app_tenant_id()) AND (SELECT public.app_is_admin()));
--> statement-breakpoint
GRANT DELETE ON public.pending_messages TO app_user;
--> statement-breakpoint
CREATE POLICY notification_logs_app_suppress ON public.notification_logs FOR DELETE TO app_user
USING (tenant_id = (SELECT public.app_tenant_id()) AND (SELECT public.app_is_admin()));
--> statement-breakpoint
GRANT DELETE ON public.notification_logs TO app_user;
