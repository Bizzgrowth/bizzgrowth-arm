-- Consola de plataforma: permisos, RLS y visibilidad pública según el estado del tenant.

-- ============================================================================
-- partner_requests: tabla de PLATAFORMA (sin tenant). Idempotente con 0061 (agente del portal).
-- RLS forzada y sin políticas: solo app_admin (BYPASSRLS) la usa.
-- ============================================================================
ALTER TABLE public.partner_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.partner_requests FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.partner_requests FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.partner_requests FROM app_user, app_public, app_report;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON public.partner_requests FROM app_admin;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.partner_requests TO app_admin;
--> statement-breakpoint
COMMENT ON TABLE public.partner_requests IS 'Solicitudes de inmobiliarias para publicar en el portal (formulario público, sin cuenta). Las revisa la consola de plataforma (estados new/contacted/approved/rejected, notas internas).';
--> statement-breakpoint
CREATE OR REPLACE TRIGGER set_updated_at BEFORE UPDATE ON public.partner_requests
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint

-- ============================================================================
-- platform_admins: superadministradores de la plataforma. Los escribe SOLO el dueño
-- (inmo_owner, CLI `npm run plataforma:admin`); la API (app_admin) solo los LEE, así que ningún
-- fallo de la API puede conceder el rol. RLS habilitada (no forzada: el dueño la administra) y
-- sin políticas: app_user/app_public/app_report no ven nada aunque tuvieran permiso.
-- ============================================================================
ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.platform_admins FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.platform_admins FROM app_user, app_public, app_report, app_admin;
--> statement-breakpoint
GRANT SELECT ON public.platform_admins TO app_admin;
--> statement-breakpoint
COMMENT ON TABLE public.platform_admins IS 'Superadministradores de la plataforma (consola /platform/*, 2FA obligatoria). Solo los concede/revoca la CLI del servidor (rol dueño); la API solo lee.';
--> statement-breakpoint

-- ============================================================================
-- tenants: estado operativo y publicación los decide la PLATAFORMA.
-- app_user ya solo puede actualizar (name, slug, logo_url, settings, public_settings,
-- bot_prompt) (0003): status/suspended_*/portal_enabled quedan fuera de su alcance.
-- ============================================================================
COMMENT ON COLUMN public.tenants.status IS 'active | suspended (lo fija la consola de plataforma; suspendida = aviso en su panel y fuera del portal).';
--> statement-breakpoint
COMMENT ON COLUMN public.tenants.portal_enabled IS 'La plataforma publica sus inmuebles en el portal y en /p/:slug (además de public_settings.catalog_enabled).';
--> statement-breakpoint

-- Catálogo público (app_public): solo inmobiliarias ACTIVAS y PUBLICADAS por la plataforma.
-- Las vistas public_catalog_* son security_invoker y unen con tenants → heredan este filtro sin
-- cambiarlas; las políticas de properties y property_media lo repiten (defensa en profundidad
-- para lecturas que no pasen por las vistas).
GRANT SELECT (status, portal_enabled) ON public.tenants TO app_public;
--> statement-breakpoint
DROP POLICY IF EXISTS tenants_public_select ON public.tenants;
--> statement-breakpoint
CREATE POLICY tenants_public_select ON public.tenants FOR SELECT TO app_public
USING (status = 'active' AND portal_enabled);
--> statement-breakpoint
DROP POLICY IF EXISTS properties_public_select ON public.properties;
--> statement-breakpoint
CREATE POLICY properties_public_select ON public.properties FOR SELECT TO app_public
USING (
  status = 'active'
  AND EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = properties.tenant_id)
);
--> statement-breakpoint
DROP POLICY IF EXISTS property_media_public_select ON public.property_media;
--> statement-breakpoint
CREATE POLICY property_media_public_select ON public.property_media FOR SELECT TO app_public
USING (
  status = 'ready'
  AND EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = property_media.tenant_id)
);
