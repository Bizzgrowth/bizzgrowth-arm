-- seguridad y relleno de `whatsapp_reception` (salud de recepción de las vías por QR; 0352).
--
-- 1. Relleno ANTES de forzar la RLS (como 0331): cada vía de Evolution que ya existe arranca con
--    `last_inbound_event_at = now()`. Sin esto, los mensajes viejos que nunca recibieron
--    confirmación (p. ej. a un celular apagado) dispararían la vigilancia apenas se despliegue.
--    Idempotente (`ON CONFLICT DO NOTHING`).
-- 2. app_user: la LEEN todos los roles del tenant (la tarjeta del número muestra «Sin recepción»
--    también al asesor y a solo lectura); NADIE la escribe como app_user. La escribe el sistema
--    (`app_admin`, BYPASSRLS): el webhook de Evolution y el trabajo `whatsapp-reception-watch`.
-- 3. Sin acceso para el chat de reportes (app_report) ni el catálogo (app_public).
-- 4. Coherencia: la vía es del mismo tenant.
INSERT INTO public.whatsapp_reception (channel_id, tenant_id, last_inbound_event_at)
SELECT c.id, c.tenant_id, now()
FROM public.whatsapp_channels c
WHERE c.provider = 'evolution'
ON CONFLICT (channel_id) DO NOTHING;
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.whatsapp_reception', 'members', 'none', 'none', 'none');
--> statement-breakpoint
REVOKE ALL ON public.whatsapp_reception FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.whatsapp_reception FROM app_public, app_report;
--> statement-breakpoint
CREATE FUNCTION public.whatsapp_reception_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_channels c
    WHERE c.id = NEW.channel_id AND c.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'whatsapp_reception: la vía no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_whatsapp_reception_same_tenant
BEFORE INSERT OR UPDATE OF channel_id, tenant_id
ON public.whatsapp_reception FOR EACH ROW EXECUTE FUNCTION public.whatsapp_reception_same_tenant();
