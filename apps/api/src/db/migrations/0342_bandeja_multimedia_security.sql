-- seguridad de lo creado en 0335 (Bandeja con multimedia y acciones sobre mensajes;
-- docs/arquitectura/CANALES-Y-BANDEJA.md §14).
--
-- 1. message_stars: estado PERSONAL (cada usuario solo sus filas, como conversation_reads). Lo
--    puede usar cualquier rol del tenant (también solo lectura: la estrella no cambia nada ajeno).
-- 2. message_revisions: auditoría del texto anterior a editar/eliminar/ocultar/restaurar. Lee SOLO
--    el admin (`conversations:moderate`); registran quienes escriben (asesor que edita o borra) y
--    el sistema (ediciones y borrados del cliente, app_admin). Nadie actualiza ni borra (solo la
--    cascada del mensaje o del tenant).
-- 3. app_media (servicio de multimedia, SEC-14): lee y escribe SOLO la columna `media` de
--    `messages` (más id/tenant/conversación para ubicarla). Nunca el texto ni otros datos del
--    cliente: los privilegios son por columna.
-- 4. Coherencia: el mensaje citado es del mismo tenant (SECURITY INVOKER: con app_user la
--    consulta pasa por RLS, como 0301).
ALTER TABLE public.message_stars ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.message_stars FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.message_stars FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.message_stars TO app_user;
--> statement-breakpoint
CREATE POLICY message_stars_app_select ON public.message_stars FOR SELECT TO app_user
USING (tenant_id = (SELECT public.app_tenant_id()) AND user_id = (SELECT public.app_user_id()));
--> statement-breakpoint
CREATE POLICY message_stars_app_insert ON public.message_stars FOR INSERT TO app_user
WITH CHECK (tenant_id = (SELECT public.app_tenant_id()) AND user_id = (SELECT public.app_user_id()));
--> statement-breakpoint
CREATE POLICY message_stars_app_delete ON public.message_stars FOR DELETE TO app_user
USING (tenant_id = (SELECT public.app_tenant_id()) AND user_id = (SELECT public.app_user_id()));
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.message_revisions', 'admins', 'writers', 'none', 'none');
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.message_revisions FROM app_admin;
--> statement-breakpoint
REVOKE ALL ON public.message_stars, public.message_revisions FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.message_stars, public.message_revisions FROM app_public, app_report;
--> statement-breakpoint
GRANT SELECT (id, tenant_id, conversation_id, media) ON public.messages TO app_media;
--> statement-breakpoint
GRANT UPDATE (media) ON public.messages TO app_media;
--> statement-breakpoint
CREATE POLICY messages_media_select ON public.messages FOR SELECT TO app_media USING (true);
--> statement-breakpoint
CREATE POLICY messages_media_update ON public.messages FOR UPDATE TO app_media
USING (true) WITH CHECK (true);
--> statement-breakpoint

-- Estrella: el mensaje y la conversación son del mismo tenant.
CREATE FUNCTION public.message_stars_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.messages m
    WHERE m.id = NEW.message_id AND m.tenant_id = NEW.tenant_id
      AND m.conversation_id = NEW.conversation_id
  ) THEN
    RAISE EXCEPTION 'message_stars: el mensaje no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_message_stars_same_tenant BEFORE INSERT ON public.message_stars
FOR EACH ROW EXECUTE FUNCTION public.message_stars_same_tenant();
--> statement-breakpoint

-- Historial: el mensaje es del mismo tenant.
CREATE FUNCTION public.message_revisions_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.messages m WHERE m.id = NEW.message_id AND m.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'message_revisions: el mensaje no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_message_revisions_same_tenant BEFORE INSERT ON public.message_revisions
FOR EACH ROW EXECUTE FUNCTION public.message_revisions_same_tenant();
--> statement-breakpoint

-- Cita: el mensaje citado es de la MISMA conversación (y por lo tanto del mismo tenant).
CREATE FUNCTION public.messages_reply_same_conversation() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.reply_to_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.messages m
    WHERE m.id = NEW.reply_to_id AND m.tenant_id = NEW.tenant_id
      AND m.conversation_id = NEW.conversation_id
  ) THEN
    RAISE EXCEPTION 'messages: el mensaje citado no es de esta conversación'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_messages_reply_same_conversation
BEFORE INSERT OR UPDATE OF reply_to_id ON public.messages
FOR EACH ROW EXECUTE FUNCTION public.messages_reply_same_conversation();
