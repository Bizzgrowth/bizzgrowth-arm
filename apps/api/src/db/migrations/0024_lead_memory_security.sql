-- Memoria del asistente por lead (resumen acumulado + perfil): trigger, coherencia de tenant y RLS.
-- La escribe el pipeline del bot (rol de sistema 'agent' → app_can_write); cualquier rol del
-- tenant puede leerla (es información de SU lead). Nadie la borra a mano: cae con el lead.
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.lead_memory
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
-- La FK a leads no pasa por RLS: sin esta comprobación se podría colgar la memoria de un lead
-- de OTRO tenant. El lead debe ser del mismo tenant que la fila. SECURITY INVOKER a propósito:
-- con app_user la consulta a leads pasa por RLS (solo ve leads del tenant del contexto).
CREATE FUNCTION public.lead_memory_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.leads l WHERE l.id = NEW.lead_id AND l.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'lead_memory: el lead no pertenece al tenant' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER lead_memory_same_tenant BEFORE INSERT OR UPDATE OF lead_id, tenant_id
ON public.lead_memory FOR EACH ROW EXECUTE FUNCTION public.lead_memory_same_tenant();
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.lead_memory', 'members', 'writers', 'writers', 'none');
