-- sugerencias de cierre del asistente (RLS y coherencia de tenant) y verificación de leads
-- por cita confirmada.
--
-- lead_close_suggestions: la crea el asistente (pipeline / bot-gateway, rol de sistema 'agent'
-- = writers) y la resuelven admin/agent desde el panel (writers). Cualquier rol del tenant la
-- lee (es información de SU lead). Nadie la borra: cae con el lead.
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.lead_close_suggestions
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
-- Las FK no pasan por RLS: sin esta comprobación se podría colgar una sugerencia (o su
-- evidencia) de un lead, conversación o mensaje de OTRO tenant. SECURITY INVOKER a propósito:
-- con app_user las consultas pasan por RLS (solo ve filas del tenant del contexto).
CREATE FUNCTION public.lead_close_suggestions_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.leads l WHERE l.id = NEW.lead_id AND l.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'lead_close_suggestions: el lead no pertenece al tenant' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.conversation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.conversations c
    WHERE c.id = NEW.conversation_id AND c.tenant_id = NEW.tenant_id AND c.lead_id = NEW.lead_id
  ) THEN
    RAISE EXCEPTION 'lead_close_suggestions: la conversación no es del lead' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.evidence_message_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.messages m
    WHERE m.id = NEW.evidence_message_id AND m.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'lead_close_suggestions: el mensaje no pertenece al tenant' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER lead_close_suggestions_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, lead_id, conversation_id, evidence_message_id
ON public.lead_close_suggestions FOR EACH ROW EXECUTE FUNCTION public.lead_close_suggestions_same_tenant();
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.lead_close_suggestions', 'members', 'writers', 'writers', 'none');
--> statement-breakpoint
-- Verificación por cita: un lead sin verificar ("Me interesa" del portal) queda verificado
-- cuando una de sus citas pasa a confirmada o realizada, venga del panel, del propietario o del
-- asistente (un solo punto en la base en vez de cada ruta). SECURITY INVOKER: quien cambia la
-- cita (admin/agent o el sistema) ya puede actualizar leads de su tenant por RLS.
CREATE FUNCTION public.verify_lead_on_appointment() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.leads
  SET verified_at = now(), verified_via = 'appointment'
  WHERE id = NEW.lead_id AND tenant_id = NEW.tenant_id AND verified_at IS NULL;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER verify_lead_on_appointment
AFTER INSERT OR UPDATE OF status ON public.appointments
FOR EACH ROW WHEN (NEW.status IN ('confirmed', 'completed'))
EXECUTE FUNCTION public.verify_lead_on_appointment();
