-- Fusión manual de leads: RLS y coherencia de tenant de `lead_merges`.
-- La crea SOLO un administrador desde el panel (`POST /v1/leads/:id/merge`, permiso
-- leads:delete: la fusión borra el lead fusionado y no se puede deshacer); cualquier rol del
-- tenant la lee (historial del lead y resolución del alias en el pipeline). Se actualiza al
-- re-apuntar fusiones anteriores (admin) y cuando el cliente fusionado vuelve a escribir por otra
-- cuenta/página (pipeline, rol de sistema 'agent' = writers). Nadie la borra: cae con el lead.
-- Columnas nuevas de `whatsapp_channels` (token_*): heredan la RLS de la tabla (escritura solo
-- admin / sistema); el job de renovación corre como sistema.
CREATE FUNCTION public.lead_merges_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  -- SECURITY INVOKER a propósito: con app_user la consulta pasa por RLS (solo ve su tenant).
  IF NOT EXISTS (
    SELECT 1 FROM public.leads l WHERE l.id = NEW.primary_lead_id AND l.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'lead_merges: el lead principal no pertenece al tenant' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.contact_channel_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.whatsapp_channels c
    WHERE c.id = NEW.contact_channel_id AND c.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'lead_merges: el canal no pertenece al tenant' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER lead_merges_same_tenant BEFORE INSERT OR UPDATE
ON public.lead_merges FOR EACH ROW EXECUTE FUNCTION public.lead_merges_same_tenant();
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.lead_merges', 'members', 'admins', 'writers', 'none');
