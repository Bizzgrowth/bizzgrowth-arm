-- «Atendido por» y «quién cambió el estado» de cada lead (columnas de 0380).
--
-- 1. El resumen `messages → conversations` (0301) además cuenta cada SALIENTE (role assistant):
--    del Empleado IA (sin usuario y no escrito desde la app del proveedor) o de una persona del
--    equipo (`sender_user_id` o `human_via_provider`), y anota la última respuesta (fecha y
--    quién) y la última persona con usuario. Un saliente con fecha anterior a la última
--    respuesta suma, pero no la pisa (la persona sí se anota si aún no había ninguna). Lo mantiene la base: nadie lo olvida y el listado de leads
--    no lee mensajes.
-- 2. Relleno de las conversaciones existentes, una inmobiliaria a la vez, sin tocar `updated_at`
--    (patrón de 0302: quita y restaura FORCE dentro de la transacción).
-- 3. Trigger `trg_leads_status_change`: anota el último cambio de estado (también el estado con
--    el que nace el lead) con la hora (ms), el usuario de la transacción (`app.user_id`) y la vía
--    (`app.actor`, como las citas de 0361): assistant | api | portal; staff si hay usuario sin
--    vía; system el resto. Cualquier otro UPDATE conserva lo anotado (la API no puede fijarlo).
--    Los leads existentes quedan sin anotar (NULL): la web no muestra nada hasta el primer cambio.
CREATE OR REPLACE FUNCTION public.messages_conversation_summary() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_provider text;
  v_human boolean;
BEGIN
  IF NEW.role = 'assistant' THEN
    v_human := NEW.sender_user_id IS NOT NULL OR NEW.human_via_provider;
    UPDATE public.conversations c
    SET last_message_at = CASE WHEN c.last_message_at IS NULL OR c.last_message_at <= NEW.created_at
          THEN NEW.created_at ELSE c.last_message_at END,
        last_message_role = CASE WHEN c.last_message_at IS NULL OR c.last_message_at <= NEW.created_at
          THEN NEW.role ELSE c.last_message_role END,
        last_message_preview = CASE WHEN c.last_message_at IS NULL OR c.last_message_at <= NEW.created_at
          THEN left(NEW.content, 140) ELSE c.last_message_preview END,
        ai_reply_count = c.ai_reply_count + CASE WHEN v_human THEN 0 ELSE 1 END,
        human_reply_count = c.human_reply_count + CASE WHEN v_human THEN 1 ELSE 0 END,
        last_reply_by = CASE WHEN c.last_reply_at IS NULL OR c.last_reply_at <= NEW.created_at
          THEN CASE WHEN v_human THEN 'human' ELSE 'ai' END ELSE c.last_reply_by END,
        last_human_user_id = CASE WHEN NEW.sender_user_id IS NOT NULL
            AND (c.last_human_user_id IS NULL OR c.last_reply_at IS NULL
              OR c.last_reply_at <= NEW.created_at)
          THEN NEW.sender_user_id ELSE c.last_human_user_id END,
        last_reply_at = greatest(c.last_reply_at, NEW.created_at)
    WHERE c.id = NEW.conversation_id;
    RETURN NULL;
  END IF;
  UPDATE public.conversations c
  SET last_message_at = NEW.created_at,
      last_message_role = NEW.role,
      last_message_preview = left(NEW.content, 140)
  WHERE c.id = NEW.conversation_id
    AND (c.last_message_at IS NULL OR c.last_message_at <= NEW.created_at);
  IF NEW.role = 'user' THEN
    IF NEW.channel_id IS NOT NULL THEN
      SELECT w.provider INTO v_provider FROM public.whatsapp_channels w WHERE w.id = NEW.channel_id;
    END IF;
    UPDATE public.conversations c
    SET last_inbound_at = NEW.created_at,
        last_inbound_channel_id = NEW.channel_id,
        last_inbound_provider = v_provider,
        reopen_sent_at = NULL
    WHERE c.id = NEW.conversation_id
      AND (c.last_inbound_at IS NULL OR c.last_inbound_at <= NEW.created_at);
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
ALTER TABLE public.tenants NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.conversations NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.messages NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.conversations DISABLE TRIGGER set_updated_at;
--> statement-breakpoint
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT t.id FROM public.tenants t ORDER BY t.id LOOP
    UPDATE public.conversations c
    SET ai_reply_count = s.ai,
        human_reply_count = s.human,
        last_reply_at = s.last_at,
        last_reply_by = s.last_by,
        last_human_user_id = s.human_id
    FROM (
      SELECT m.conversation_id,
        count(*) FILTER (WHERE m.sender_user_id IS NULL AND NOT m.human_via_provider)::int AS ai,
        count(*) FILTER (WHERE m.sender_user_id IS NOT NULL OR m.human_via_provider)::int AS human,
        max(m.created_at) AS last_at,
        (array_agg(CASE WHEN m.sender_user_id IS NOT NULL OR m.human_via_provider
            THEN 'human' ELSE 'ai' END ORDER BY m.created_at DESC, m.id DESC))[1] AS last_by,
        (array_agg(m.sender_user_id ORDER BY m.created_at DESC, m.id DESC)
          FILTER (WHERE m.sender_user_id IS NOT NULL))[1] AS human_id
      FROM public.messages m
      WHERE m.tenant_id = r.id AND m.role = 'assistant'
      GROUP BY m.conversation_id
    ) s
    WHERE c.id = s.conversation_id AND c.tenant_id = r.id;
  END LOOP;
END;
$$;
--> statement-breakpoint
ALTER TABLE public.conversations ENABLE TRIGGER set_updated_at;
--> statement-breakpoint
ALTER TABLE public.tenants FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.conversations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.messages FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE FUNCTION public.leads_status_change() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_user uuid := public.app_user_id();
  v_actor text := nullif(current_setting('app.actor', true), '');
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    NEW.status_changed_at := OLD.status_changed_at;
    NEW.status_changed_source := OLD.status_changed_source;
    NEW.status_changed_user_id := OLD.status_changed_user_id;
    RETURN NEW;
  END IF;
  -- Hora real (no la del inicio de la transacción), en milisegundos como el resto de marcas.
  NEW.status_changed_at := date_trunc('milliseconds', clock_timestamp());
  NEW.status_changed_user_id := v_user;
  NEW.status_changed_source := CASE
    WHEN v_actor IN ('assistant', 'api', 'portal') THEN v_actor
    WHEN v_user IS NOT NULL THEN 'staff'
    ELSE 'system'
  END;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.leads_status_change() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER trg_leads_status_change BEFORE INSERT OR UPDATE ON public.leads
FOR EACH ROW EXECUTE FUNCTION public.leads_status_change();
