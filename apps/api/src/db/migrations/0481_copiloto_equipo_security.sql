-- seguridad del copiloto del equipo por WhatsApp (0480; docs/arquitectura/COPILOTO.md).
--
-- 1. copilot_members (personas autorizadas): solo el ADMIN de su tenant la ve y la gestiona
--    (`settings:manage`). El pipeline la lee y anota lo aprendido (LID, último uso) como sistema.
-- 2. copilot_actions (propuestas que esperan el SÍ), copilot_messages (bitácora corta del chat) y
--    copilot_media (fotos que entraron por el copiloto, para avisar el resultado de la moderación):
--    lee el admin de su tenant; escribe solo el sistema (app_admin).
-- 3. Sin acceso de app_public/app_report. Triggers updated_at y de coherencia de tenant (usuario
--    vinculado y persona de cada propuesta o mensaje del mismo tenant).
SELECT public.apply_tenant_rls('public.copilot_members', 'admins', 'admins', 'admins', 'admins');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.copilot_actions', 'admins', 'none', 'none', 'none');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.copilot_messages', 'admins', 'none', 'none', 'none');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.copilot_media', 'admins', 'none', 'none', 'none');
--> statement-breakpoint
REVOKE ALL ON public.copilot_media FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.copilot_media FROM app_public, app_report;
--> statement-breakpoint
REVOKE ALL ON public.copilot_members FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.copilot_members FROM app_public, app_report;
--> statement-breakpoint
REVOKE ALL ON public.copilot_actions FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.copilot_actions FROM app_public, app_report;
--> statement-breakpoint
REVOKE ALL ON public.copilot_messages FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.copilot_messages FROM app_public, app_report;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.copilot_members FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.copilot_actions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
CREATE FUNCTION public.copilot_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_TABLE_NAME = 'copilot_members' THEN
    IF NEW.user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.users u WHERE u.id = NEW.user_id AND u.tenant_id = NEW.tenant_id
    ) THEN
      RAISE EXCEPTION 'copilot_members: el usuario no pertenece al tenant'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.member_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.copilot_members m WHERE m.id = NEW.member_id AND m.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION '%: la persona no pertenece al tenant', TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_copilot_members_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, user_id ON public.copilot_members
FOR EACH ROW EXECUTE FUNCTION public.copilot_same_tenant();
--> statement-breakpoint
CREATE TRIGGER trg_copilot_actions_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, member_id ON public.copilot_actions
FOR EACH ROW EXECUTE FUNCTION public.copilot_same_tenant();
--> statement-breakpoint
CREATE TRIGGER trg_copilot_messages_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, member_id ON public.copilot_messages
FOR EACH ROW EXECUTE FUNCTION public.copilot_same_tenant();
--> statement-breakpoint
CREATE TRIGGER trg_copilot_media_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, member_id ON public.copilot_media
FOR EACH ROW EXECUTE FUNCTION public.copilot_same_tenant();
