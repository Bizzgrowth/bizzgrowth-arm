-- seguridad de la voz del Empleado IA (0470).
--
-- 1. assistant_voice (ajustes de voz, una fila por tenant): la LEEN todos los roles del tenant (la
--    API decide qué se muestra); la crea un administrador; la actualizan quienes pueden escribir
--    (el pipeline del Empleado IA anota el día del aviso de «sin saldo» con rol de escritura;
--    quién cambia los ajustes lo decide la API con `assistant:configure`). Nadie borra.
-- 2. lead_voices (la voz fija de cada cliente): leen todos, escriben quienes pueden escribir (el
--    pipeline la asigna con el contexto del Empleado IA); no se borra salvo en cascada con el lead.
-- 3. Sin acceso de `app_public`/`app_report`. Trigger de coherencia: la voz fija pertenece a un
--    lead del mismo tenant (SECURITY INVOKER, como 0450).
SELECT public.apply_tenant_rls('public.assistant_voice', 'members', 'admins', 'writers', 'none');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.lead_voices', 'members', 'writers', 'writers', 'none');
--> statement-breakpoint
REVOKE ALL ON public.assistant_voice FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.assistant_voice FROM app_public, app_report;
--> statement-breakpoint
REVOKE ALL ON public.lead_voices FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.lead_voices FROM app_public, app_report;
--> statement-breakpoint
CREATE TRIGGER set_updated_at
BEFORE UPDATE ON public.assistant_voice
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
CREATE FUNCTION public.lead_voices_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.leads l WHERE l.id = NEW.lead_id AND l.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'lead_voices: el lead no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_lead_voices_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, lead_id ON public.lead_voices
FOR EACH ROW EXECUTE FUNCTION public.lead_voices_same_tenant();
