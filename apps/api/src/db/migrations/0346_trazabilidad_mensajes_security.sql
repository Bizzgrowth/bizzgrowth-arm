-- trazabilidad completa de mensajes (docs/arquitectura/CANALES-Y-BANDEJA.md §15).
--
-- 1. message_revisions: el historial de ediciones y eliminaciones lo ve TODO el equipo
--    (decisión del usuario: «así evitamos perder algo importante o saber por qué se borró»). Qué
--    rol ve el CONTENIDO de lo eliminado u oculto lo decide la API con Configuración › Bandeja
--    (`deleted_content_visibility`, por defecto todo el equipo). Siguen sin UPDATE ni DELETE
--    para nadie (solo la cascada del mensaje o del tenant: supresión Ley 1581).
-- 2. Relleno idempotente de lo anterior a `message_revisions.via` y `messages.deleted_via`
--    (`team` con autor en el CRM = `crm`; sin autor = desde el celular).
SELECT public.apply_tenant_rls('public.message_revisions', 'members', 'writers', 'none', 'none');
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.message_revisions FROM app_admin;
--> statement-breakpoint
REVOKE ALL ON public.message_revisions FROM PUBLIC, app_public, app_report;
--> statement-breakpoint

-- RLS forzada: como 0252/0302, se quita y se restaura FORCE dentro de la misma transacción.
ALTER TABLE public.message_revisions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.messages NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE public.message_revisions
SET via = CASE
  WHEN actor = 'customer' THEN 'customer'
  WHEN actor_user_id IS NOT NULL THEN 'crm'
  ELSE 'phone'
END
WHERE via IS NULL;
--> statement-breakpoint
UPDATE public.messages m
SET deleted_via = CASE
      WHEN m.deleted_by = 'customer' THEN 'customer'
      WHEN r.actor_user_id IS NOT NULL THEN 'crm'
      ELSE 'phone'
    END,
    deleted_by_user_id = r.actor_user_id
FROM (
  SELECT DISTINCT ON (message_id) message_id, actor_user_id
  FROM public.message_revisions
  WHERE action = 'delete'
  ORDER BY message_id, created_at DESC
) r
WHERE m.id = r.message_id AND m.deleted_at IS NOT NULL AND m.deleted_via IS NULL;
--> statement-breakpoint
UPDATE public.messages
SET deleted_via = CASE WHEN deleted_by = 'customer' THEN 'customer' ELSE 'phone' END
WHERE deleted_at IS NOT NULL AND deleted_via IS NULL;
--> statement-breakpoint
ALTER TABLE public.messages FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.message_revisions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

-- Quien eliminó desde el CRM es del mismo tenant que el mensaje.
CREATE FUNCTION public.messages_deleted_by_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.deleted_by_user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = NEW.deleted_by_user_id AND u.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'messages: quien eliminó no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_messages_deleted_by_same_tenant
BEFORE INSERT OR UPDATE OF deleted_by_user_id ON public.messages
FOR EACH ROW EXECUTE FUNCTION public.messages_deleted_by_same_tenant();
