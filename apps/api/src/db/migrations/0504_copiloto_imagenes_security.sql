-- Personalizada: seguridad de lo creado en 0497 (imágenes con IA del copiloto).
--
-- copilot_images (versiones) y copilot_image_events (guardada / vencida / original recuperada):
-- de SOLO AGREGAR. Las escribe solo el sistema (app_admin: el copiloto corre como sistema) con
-- INSERT; nadie las actualiza ni las borra (salvo la cascada al borrar la inmobiliaria); el admin de
-- la inmobiliaria las lee cualquier rol con su RLS (historial de versiones en la ficha); nadie más.
-- ai_image_routing: «Modelo para imágenes» de la PLATAFORMA (como ai_routing: RLS forzada sin
-- políticas, solo app_admin). property_media.ai_edited: el catálogo público la puede leer (el aviso
-- «Foto editada con IA» solo se muestra si la inmobiliaria lo activa).
SELECT public.apply_tenant_rls('public.copilot_images', 'members', 'none', 'none', 'none');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.copilot_image_events', 'members', 'none', 'none', 'none');
--> statement-breakpoint
REVOKE ALL ON public.copilot_images, public.copilot_image_events FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.copilot_images, public.copilot_image_events FROM app_public, app_report;
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.copilot_images, public.copilot_image_events FROM app_user;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.copilot_images, public.copilot_image_events FROM app_admin;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.copilot_images, public.copilot_image_events TO app_admin;
--> statement-breakpoint
-- Coherencia de inmobiliaria: la persona, la versión anterior, la raíz, el apartamento, la versión
-- del evento y la foto guardada son de la MISMA inmobiliaria que la fila.
CREATE FUNCTION public.copilot_image_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.member_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.copilot_members m WHERE m.id = NEW.member_id AND m.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION '%: la persona no pertenece al tenant', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.property_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.properties p WHERE p.id = NEW.property_id AND p.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION '%: el apartamento no pertenece al tenant', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF TG_TABLE_NAME = 'copilot_images' THEN
    IF (NEW.parent_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.copilot_images i WHERE i.id = NEW.parent_id AND i.tenant_id = NEW.tenant_id))
       OR (NEW.root_id IS NOT NULL AND NEW.root_id <> NEW.id AND NOT EXISTS (
          SELECT 1 FROM public.copilot_images i WHERE i.id = NEW.root_id AND i.tenant_id = NEW.tenant_id)) THEN
      RAISE EXCEPTION 'copilot_images: la versión anterior no pertenece al tenant' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM public.copilot_images i WHERE i.id = NEW.image_id AND i.tenant_id = NEW.tenant_id
    ) THEN
      RAISE EXCEPTION 'copilot_image_events: la versión no pertenece al tenant' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.media_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.property_media pm WHERE pm.id = NEW.media_id AND pm.tenant_id = NEW.tenant_id
    ) THEN
      RAISE EXCEPTION 'copilot_image_events: la foto no pertenece al tenant' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_copilot_images_same_tenant
BEFORE INSERT ON public.copilot_images
FOR EACH ROW EXECUTE FUNCTION public.copilot_image_same_tenant();
--> statement-breakpoint
CREATE TRIGGER trg_copilot_image_events_same_tenant
BEFORE INSERT ON public.copilot_image_events
FOR EACH ROW EXECUTE FUNCTION public.copilot_image_same_tenant();
--> statement-breakpoint
COMMENT ON TABLE public.copilot_images IS 'Versiones de imagen del copiloto (solo agregar): archivo privado, versión de la que nace, origen, instrucción, modelo, formato, tamaño, costo, persona, chat y fecha.';
--> statement-breakpoint
COMMENT ON TABLE public.copilot_image_events IS 'Lo que pasó con cada versión (solo agregar): guardada en una publicación (con la foto que reemplazó, que se conserva), vencida (archivo borrado por retención) u original recuperada.';
--> statement-breakpoint
ALTER TABLE public.ai_image_routing ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ai_image_routing FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.ai_image_routing FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.ai_image_routing FROM app_user, app_public, app_report;
--> statement-breakpoint
REVOKE TRUNCATE ON public.ai_image_routing FROM app_admin;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_image_routing TO app_admin;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.ai_image_routing FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
COMMENT ON TABLE public.ai_image_routing IS '«Modelo para imágenes» del copiloto (Gemini Image): posición 1 = principal, 2 = respaldo. Sin filas = las imágenes no funcionan (nunca se supone un modelo).';
--> statement-breakpoint
GRANT SELECT (ai_edited) ON public.property_media TO app_public;
