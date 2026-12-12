-- seguridad de lo creado en 0300 (CANALES-Y-BANDEJA.md §2).
--
-- 1. whatsapp_numbers (bandejas): lee cualquier rol del tenant (asesor y solo lectura ven el
--    estado, sin secretos: la API redacta lo técnico); escribe solo el administrador.
-- 2. whatsapp_channels: la lectura pasa de `writers` (0013) a `members` (solo lectura ve el
--    estado de las vías). Las credenciales siguen cifradas con AES-256-GCM (la clave solo la
--    tiene la API) y la API nunca las devuelve; escritura igual (admins).
-- 3. conversation_reads: estado PERSONAL (cada usuario solo sus filas, como el chat del dashboard).
-- 4. Coherencia de tenant que la FK no ve (las FK no pasan por RLS): vía ↔ número, vía activa,
--    vía de cada mensaje, conversación de cada lectura y quién tomó la conversación. Funciones
--    SECURITY INVOKER a propósito (como 0027): con app_user las consultas pasan por RLS y solo
--    ven filas del tenant del contexto.
-- 5. Límite de números vigentes por inmobiliaria (`tenants.whatsapp_numbers_limit`, lo fija la
--    plataforma): la API responde PLAN_LIMIT antes; este trigger es la defensa en profundidad.
-- 6. Resumen de la conversación para la bandeja (trigger AFTER INSERT de messages).
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.whatsapp_numbers
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.whatsapp_numbers', 'members', 'admins', 'admins', 'admins');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.whatsapp_channels', 'members', 'admins', 'admins', 'admins');
--> statement-breakpoint
ALTER TABLE public.conversation_reads ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.conversation_reads FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.conversation_reads FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.conversation_reads TO app_user;
--> statement-breakpoint
CREATE POLICY conversation_reads_app_select ON public.conversation_reads FOR SELECT TO app_user
USING (tenant_id = (SELECT public.app_tenant_id()) AND user_id = (SELECT public.app_user_id()));
--> statement-breakpoint
CREATE POLICY conversation_reads_app_insert ON public.conversation_reads FOR INSERT TO app_user
WITH CHECK (tenant_id = (SELECT public.app_tenant_id()) AND user_id = (SELECT public.app_user_id()));
--> statement-breakpoint
CREATE POLICY conversation_reads_app_update ON public.conversation_reads FOR UPDATE TO app_user
USING (tenant_id = (SELECT public.app_tenant_id()) AND user_id = (SELECT public.app_user_id()))
WITH CHECK (tenant_id = (SELECT public.app_tenant_id()) AND user_id = (SELECT public.app_user_id()));
--> statement-breakpoint
CREATE POLICY conversation_reads_app_delete ON public.conversation_reads FOR DELETE TO app_user
USING (tenant_id = (SELECT public.app_tenant_id()) AND user_id = (SELECT public.app_user_id()));
--> statement-breakpoint
REVOKE ALL ON public.whatsapp_numbers, public.conversation_reads FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.whatsapp_numbers, public.conversation_reads FROM app_public, app_report;
--> statement-breakpoint

-- Número (bandeja): vía activa de ESTE número y del mismo tenant; límite de números vigentes.
CREATE FUNCTION public.whatsapp_numbers_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_limit integer;
  v_live integer;
BEGIN
  IF NEW.active_channel_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.whatsapp_channels c
    WHERE c.id = NEW.active_channel_id AND c.number_id = NEW.id AND c.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'whatsapp_numbers: la vía activa no es una vía de este número'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.archived_at IS NULL AND (TG_OP = 'INSERT' OR OLD.archived_at IS NOT NULL) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('whatsapp_numbers:' || NEW.tenant_id::text, 0));
    SELECT t.whatsapp_numbers_limit INTO v_limit FROM public.tenants t WHERE t.id = NEW.tenant_id;
    SELECT count(*) INTO v_live FROM public.whatsapp_numbers n
    WHERE n.tenant_id = NEW.tenant_id AND n.archived_at IS NULL AND n.id <> NEW.id;
    IF v_limit IS NULL OR v_live >= v_limit THEN
      RAISE EXCEPTION 'whatsapp_numbers_limit: la inmobiliaria ya tiene % de % números', v_live, coalesce(v_limit, 0)
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_whatsapp_numbers_guard
BEFORE INSERT OR UPDATE OF active_channel_id, archived_at, tenant_id
ON public.whatsapp_numbers FOR EACH ROW EXECUTE FUNCTION public.whatsapp_numbers_guard();
--> statement-breakpoint

-- Vía: su número es del mismo tenant; no se mueve a otro número mientras sea la activa del suyo.
CREATE FUNCTION public.whatsapp_channels_number_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.number_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.whatsapp_numbers n
    WHERE n.id = NEW.number_id AND n.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'whatsapp_channels: el número no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.number_id IS DISTINCT FROM NEW.number_id AND EXISTS (
    SELECT 1 FROM public.whatsapp_numbers n
    WHERE n.active_channel_id = NEW.id AND n.id IS DISTINCT FROM NEW.number_id
  ) THEN
    RAISE EXCEPTION 'whatsapp_channels: la vía sigue siendo la activa de su número'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_whatsapp_channels_number_guard
BEFORE INSERT OR UPDATE OF number_id, tenant_id
ON public.whatsapp_channels FOR EACH ROW EXECUTE FUNCTION public.whatsapp_channels_number_guard();
--> statement-breakpoint

-- Mensaje: la vía por la que entró/salió es del mismo tenant.
CREATE FUNCTION public.messages_channel_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.channel_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.whatsapp_channels c
    WHERE c.id = NEW.channel_id AND c.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'messages: la vía no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_messages_channel_same_tenant
BEFORE INSERT OR UPDATE OF channel_id, tenant_id
ON public.messages FOR EACH ROW EXECUTE FUNCTION public.messages_channel_same_tenant();
--> statement-breakpoint

-- Lectura: la conversación es del mismo tenant.
CREATE FUNCTION public.conversation_reads_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.conversations c
    WHERE c.id = NEW.conversation_id AND c.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'conversation_reads: la conversación no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_conversation_reads_same_tenant
BEFORE INSERT OR UPDATE OF conversation_id, tenant_id
ON public.conversation_reads FOR EACH ROW EXECUTE FUNCTION public.conversation_reads_same_tenant();
--> statement-breakpoint

-- Conversación: quien la toma es usuario del mismo tenant; la vía del último entrante también.
CREATE FUNCTION public.conversations_inbox_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.taken_by IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = NEW.taken_by AND u.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'conversations: quien la toma no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.last_inbound_channel_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.whatsapp_channels c
    WHERE c.id = NEW.last_inbound_channel_id AND c.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'conversations: la vía no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_conversations_inbox_same_tenant
BEFORE INSERT OR UPDATE OF taken_by, last_inbound_channel_id, tenant_id
ON public.conversations FOR EACH ROW EXECUTE FUNCTION public.conversations_inbox_same_tenant();
--> statement-breakpoint

-- Resumen para la bandeja: lo mantiene la base al insertar cada mensaje (nadie lo olvida y no
-- se recalcula al listar). Un mensaje con fecha anterior al último no lo pisa. El entrante del
-- cliente (role = user) guarda su vía y proveedor y limpia la reapertura (anti-spam, §6.4).
CREATE FUNCTION public.messages_conversation_summary() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_provider text;
BEGIN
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
CREATE TRIGGER trg_messages_conversation_summary
AFTER INSERT ON public.messages
FOR EACH ROW EXECUTE FUNCTION public.messages_conversation_summary();
