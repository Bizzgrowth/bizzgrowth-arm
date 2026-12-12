-- Personalizada: seguridad de lo creado en 0530 (videos para estados / reels del copiloto).
--
-- copilot_videos: la escribe solo el sistema (app_admin: el copiloto y la entrega del video corren
-- como sistema) con INSERT y UPDATE (encolado → enviado | falló); nadie la borra (salvo la cascada
-- al borrar la inmobiliaria). Por RLS solo la lee el administrador de la inmobiliaria (trae los
-- chats del equipo). Sin acceso para app_public ni app_report. El servicio `media` (app_media) NO
-- la ve: su trabajo solo lleva las claves de los archivos y los textos del video.
SELECT public.apply_tenant_rls('public.copilot_videos', 'admins', 'none', 'none', 'none');
--> statement-breakpoint
REVOKE ALL ON public.copilot_videos FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.copilot_videos FROM app_public, app_report;
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.copilot_videos FROM app_user;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON public.copilot_videos FROM app_admin;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.copilot_videos TO app_admin;
--> statement-breakpoint
-- Coherencia de inmobiliaria: la persona, el apartamento y la línea son de la MISMA inmobiliaria.
CREATE FUNCTION public.copilot_video_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.member_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.copilot_members m WHERE m.id = NEW.member_id AND m.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'copilot_videos: la persona no pertenece al tenant' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.property_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.properties p WHERE p.id = NEW.property_id AND p.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'copilot_videos: el apartamento no pertenece al tenant' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.channel_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.whatsapp_channels c WHERE c.id = NEW.channel_id AND c.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'copilot_videos: la línea no pertenece al tenant' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_copilot_videos_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, member_id, property_id, channel_id ON public.copilot_videos
FOR EACH ROW EXECUTE FUNCTION public.copilot_video_same_tenant();
--> statement-breakpoint
COMMENT ON TABLE public.copilot_videos IS 'Videos 9:16 para estados de WhatsApp / reels pedidos al copiloto: a dónde se envían, lo pedido (fotos, segundos, texto destacado), el archivo privado, el resultado y el motivo de la falla; tope diario por inmobiliaria.';
