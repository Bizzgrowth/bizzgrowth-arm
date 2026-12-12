-- Canales de mensajería (Instagram/Messenger): coherencia de tenant de lo nuevo.
-- La FK leads.contact_channel_id → whatsapp_channels no pasa por RLS: sin esta comprobación un
-- lead podría quedar atado al canal (cuenta de Instagram / página) de OTRO tenant y sus
-- respuestas saldrían por esa cuenta. SECURITY INVOKER a propósito (como lead_memory): con
-- app_user la consulta a whatsapp_channels pasa por RLS (solo ve canales del tenant del contexto;
-- quien escribe leads —writers y el rol de sistema del bot— puede leer canales).
CREATE FUNCTION public.leads_contact_channel_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.contact_channel_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.whatsapp_channels c
    WHERE c.id = NEW.contact_channel_id AND c.tenant_id = NEW.tenant_id
      AND c.channel_type = NEW.channel
  ) THEN
    RAISE EXCEPTION 'leads: el canal de contacto no pertenece al tenant o no es del mismo tipo'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER leads_contact_channel_same_tenant
BEFORE INSERT OR UPDATE OF contact_channel_id, tenant_id, channel
ON public.leads FOR EACH ROW EXECUTE FUNCTION public.leads_contact_channel_same_tenant();
