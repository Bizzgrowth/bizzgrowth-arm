-- seguridad de `lead_notes` (notas del equipo sobre un lead, con autor y fecha; 0440).
--
-- 1. app_user: la LEEN todos los roles del tenant (la API decide qué se muestra; las notas son del
--    equipo y los nombres de autor ya los ve cualquier rol con `team:read`).
-- 2. INSERT: solo quien puede escribir y SOLO a su nombre (`author_id` = el usuario de la sesión):
--    nadie firma una nota con el nombre de otra persona.
-- 3. DELETE: el autor de la nota o un administrador (como la API).
-- 4. UPDATE: las notas no se editan; la única columna que cambia es `lead_id` (la fusión de dos
--    leads mueve las notas del fusionado al que queda): UPDATE por columna, solo escritores.
-- 5. Coherencia: el lead y el autor son del mismo tenant (SECURITY INVOKER, como 0350). Sin acceso
--    de `app_public`/`app_report`.
SELECT public.apply_tenant_rls('public.lead_notes', 'members', 'none', 'writers', 'none');
--> statement-breakpoint
REVOKE ALL ON public.lead_notes FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.lead_notes FROM app_public, app_report;
--> statement-breakpoint
REVOKE UPDATE ON public.lead_notes FROM app_user;
--> statement-breakpoint
GRANT UPDATE (lead_id) ON public.lead_notes TO app_user;
--> statement-breakpoint
GRANT INSERT, DELETE ON public.lead_notes TO app_user;
--> statement-breakpoint
CREATE POLICY lead_notes_app_insert ON public.lead_notes FOR INSERT TO app_user
WITH CHECK (tenant_id = (SELECT public.app_tenant_id())
            AND (SELECT public.app_can_write())
            AND author_id = (SELECT public.app_user_id()));
--> statement-breakpoint
CREATE POLICY lead_notes_app_delete ON public.lead_notes FOR DELETE TO app_user
USING (tenant_id = (SELECT public.app_tenant_id())
       AND (SELECT public.app_can_write())
       AND (author_id = (SELECT public.app_user_id()) OR (SELECT public.app_is_admin())));
--> statement-breakpoint
CREATE FUNCTION public.lead_notes_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.leads l WHERE l.id = NEW.lead_id AND l.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'lead_notes: el lead no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.author_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = NEW.author_id AND u.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'lead_notes: el autor no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_lead_notes_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, lead_id, author_id ON public.lead_notes
FOR EACH ROW EXECUTE FUNCTION public.lead_notes_same_tenant();
