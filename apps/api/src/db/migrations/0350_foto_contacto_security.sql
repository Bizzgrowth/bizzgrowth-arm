-- seguridad de `contact_avatars` (foto de perfil del contacto guardada; 0349).
-- (docs/arquitectura/CANALES-Y-BANDEJA.md §17).
--
-- 1. app_user: la LEEN todos los roles del tenant (la lista de la bandeja la une); qué rol recibe
--    la foto lo decide la API (FIELD_POLICY: solo lectura no, como el teléfono). La escriben los
--    writers: el refresco corre con el contexto del asistente (rol agent) desde el pipeline, el
--    trabajo `contact-avatar` y el perfil del contacto.
-- 2. app_media (servicio de multimedia, SEC-14): lee SOLO las columnas que ubican la foto y su
--    estado, y actualiza SOLO estado y claves de archivo (por columna, como `messages.media`).
--    Nunca el teléfono ni otros datos del lead.
-- 3. Coherencia: el lead es del mismo tenant (SECURITY INVOKER, como 0340).
SELECT public.apply_tenant_rls('public.contact_avatars', 'members', 'writers', 'writers', 'writers');
--> statement-breakpoint
REVOKE ALL ON public.contact_avatars FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.contact_avatars FROM app_public, app_report;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.contact_avatars
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
GRANT SELECT (id, tenant_id, lead_id, status, source_hash, source_key, thumb_key, full_key)
  ON public.contact_avatars TO app_media;
--> statement-breakpoint
GRANT UPDATE (status, source_hash, source_key, thumb_key, full_key)
  ON public.contact_avatars TO app_media;
--> statement-breakpoint
CREATE POLICY contact_avatars_media_select ON public.contact_avatars FOR SELECT TO app_media
USING (true);
--> statement-breakpoint
CREATE POLICY contact_avatars_media_update ON public.contact_avatars FOR UPDATE TO app_media
USING (true) WITH CHECK (true);
--> statement-breakpoint

CREATE FUNCTION public.contact_avatars_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.leads l WHERE l.id = NEW.lead_id AND l.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'contact_avatars: el lead no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_contact_avatars_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, lead_id ON public.contact_avatars
FOR EACH ROW EXECUTE FUNCTION public.contact_avatars_same_tenant();
