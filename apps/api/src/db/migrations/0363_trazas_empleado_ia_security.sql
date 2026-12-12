-- seguridad de `assistant_turn_traces` (traza interna de cada turno del Empleado IA; 0360).
--
-- 1. app_user: la LEEN todos los roles del tenant (como los mensajes de la conversación: la Bandeja
--    la muestra plegada bajo la respuesta); NADIE la escribe como app_user. La escribe el sistema
--    (`app_admin`, BYPASSRLS): el trabajo de respuesta y el antiabuso.
-- 2. Sin acceso para el chat de reportes (app_report) ni el catálogo (app_public).
-- 3. Coherencia: la conversación y los mensajes son del mismo tenant.
SELECT public.apply_tenant_rls('public.assistant_turn_traces', 'members', 'none', 'none', 'none');
--> statement-breakpoint
REVOKE ALL ON public.assistant_turn_traces FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.assistant_turn_traces FROM app_public, app_report;
--> statement-breakpoint
CREATE FUNCTION public.assistant_turn_traces_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.conversations c
    WHERE c.id = NEW.conversation_id AND c.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'assistant_turn_traces: la conversación no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.messages m
    WHERE m.id IN (NEW.trigger_message_id, NEW.reply_message_id)
      AND (m.tenant_id <> NEW.tenant_id OR m.conversation_id <> NEW.conversation_id)
  ) THEN
    RAISE EXCEPTION 'assistant_turn_traces: el mensaje no es de esta conversación'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_assistant_turn_traces_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, conversation_id, trigger_message_id, reply_message_id
ON public.assistant_turn_traces FOR EACH ROW EXECUTE FUNCTION public.assistant_turn_traces_same_tenant();
