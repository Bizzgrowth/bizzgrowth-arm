-- Bandeja como WhatsApp Web, parte 2. Seguridad de lo creado en 0340
-- (docs/arquitectura/CANALES-Y-BANDEJA.md §14).
--
-- 1. contact_blocks: bloquear/desbloquear lo hace quien responde chats (writers: admin y asesor,
--    como `conversations:write`); lo leen todos los roles del tenant (la bandeja muestra
--    "Bloqueado"). El pipeline lo consulta como sistema (app_admin).
-- 2. inbox_labels y quick_replies: los edita el admin (`settings:manage`); los leen todos.
--    conversation_labels: ponerlas/quitarlas en un chat, writers (`conversations:write`).
-- 3. inbox_settings (límites del anti-spam): los lee cualquier rol, los cambia el admin; nadie
--    borra (sin fila = valores por defecto).
-- 4. conversation_reads: columnas nuevas (fijado, archivado, no leído) con las políticas
--    PERSONALES de 0301 (cada usuario solo sus filas).
-- 5. Coherencia de tenant que la FK no ve (SECURITY INVOKER, como 0301): etiqueta y conversación
--    de cada asignación, lead y línea de cada bloqueo, y quién abrió/eliminó cada conversación.
SELECT public.apply_tenant_rls('public.contact_blocks', 'members', 'writers', 'writers', 'writers');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.inbox_labels', 'members', 'admins', 'admins', 'admins');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.conversation_labels', 'members', 'writers', 'none', 'writers');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.quick_replies', 'members', 'admins', 'admins', 'admins');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.inbox_settings', 'members', 'admins', 'admins', 'none');
--> statement-breakpoint
REVOKE ALL ON public.contact_blocks, public.inbox_labels, public.conversation_labels,
  public.quick_replies, public.inbox_settings FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.contact_blocks, public.inbox_labels, public.conversation_labels,
  public.quick_replies, public.inbox_settings FROM app_public, app_report;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.inbox_labels
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.quick_replies
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.inbox_settings
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint

CREATE FUNCTION public.conversation_labels_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.conversations c WHERE c.id = NEW.conversation_id AND c.tenant_id = NEW.tenant_id
  ) OR NOT EXISTS (
    SELECT 1 FROM public.inbox_labels l WHERE l.id = NEW.label_id AND l.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'conversation_labels: la conversación o la etiqueta no pertenecen al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_conversation_labels_same_tenant
BEFORE INSERT OR UPDATE ON public.conversation_labels
FOR EACH ROW EXECUTE FUNCTION public.conversation_labels_same_tenant();
--> statement-breakpoint

CREATE FUNCTION public.contact_blocks_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.lead_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.leads l WHERE l.id = NEW.lead_id AND l.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'contact_blocks: el lead no pertenece al tenant' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.number_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.whatsapp_numbers n WHERE n.id = NEW.number_id AND n.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'contact_blocks: la línea no pertenece al tenant' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.blocked_by IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = NEW.blocked_by AND u.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'contact_blocks: quien bloquea no pertenece al tenant' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_contact_blocks_same_tenant
BEFORE INSERT OR UPDATE ON public.contact_blocks
FOR EACH ROW EXECUTE FUNCTION public.contact_blocks_same_tenant();
--> statement-breakpoint

CREATE FUNCTION public.conversations_people_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF (NEW.opened_by IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.users u WHERE u.id = NEW.opened_by AND u.tenant_id = NEW.tenant_id))
     OR (NEW.deleted_by IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.users u WHERE u.id = NEW.deleted_by AND u.tenant_id = NEW.tenant_id)) THEN
    RAISE EXCEPTION 'conversations: el usuario no pertenece al tenant' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_conversations_people_same_tenant
BEFORE INSERT OR UPDATE OF opened_by, deleted_by, tenant_id
ON public.conversations FOR EACH ROW EXECUTE FUNCTION public.conversations_people_same_tenant();
