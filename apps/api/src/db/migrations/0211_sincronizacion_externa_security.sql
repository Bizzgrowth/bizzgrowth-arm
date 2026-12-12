-- sincronización con Wasi y Notion. Seguridad de lo creado en 0210.
--
-- 1. external_sync_refs (enlaces externos de propiedades y propietarios): la lee solo el
--    administrador del tenant (el estado se muestra con `integrations:manage`); la escribe el
--    trabajo `external-sync` como sistema (app_admin). app_report y app_public: nada.
-- 2. external_sync_wanted(tenant): ¿la inmobiliaria tiene Wasi o Notion con credenciales
--    propias, habilitada y con la sincronización automática activada? Lo consulta la API DENTRO
--    de la transacción del cambio para emitir (o no) el evento `external_sync.requested` al
--    outbox: sin integración activa no se encola nada. Un asesor no puede leer
--    integration_settings (RLS solo admin) → SECURITY DEFINER del dueño, con una política de
--    lectura para el dueño (la tabla tiene RLS forzada), y devuelve SOLO un booleano del
--    tenant de la transacción (nunca config ni secretos; con contexto de otro tenant → false).
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.external_sync_refs
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.external_sync_refs', 'admins', 'none', 'none', 'none');
--> statement-breakpoint
REVOKE ALL ON public.external_sync_refs FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.external_sync_refs FROM app_public, app_report;
--> statement-breakpoint
COMMENT ON TABLE public.external_sync_refs IS 'Enlace de cada propiedad/propietario con Wasi y Notion (id y URL externos, estado, último error propio sin datos del proveedor, huella del contenido enviado). Sin FK a la entidad: sobrevive a su borrado para retirarla en el proveedor.';
--> statement-breakpoint
DO $$
BEGIN
  EXECUTE format(
    'CREATE POLICY integration_settings_owner_sync_select ON public.integration_settings FOR SELECT TO %I USING (true)',
    current_user
  );
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.external_sync_wanted(p_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.integration_settings s
    WHERE s.tenant_id = p_tenant
      AND (public.app_tenant_id() IS NULL OR public.app_tenant_id() = p_tenant)
      AND s.kind IN ('wasi', 'notion')
      AND s.enabled
      AND s.secrets_encrypted IS NOT NULL
      AND coalesce(s.config ->> 'sync_enabled', 'false') = 'true'
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.external_sync_wanted(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.external_sync_wanted(uuid) TO app_user, app_admin;
