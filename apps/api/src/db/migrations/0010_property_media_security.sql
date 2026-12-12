-- Multimedia de propiedades: trigger de updated_at, RLS y lectura pública.
-- app_user: cualquier rol del tenant lee; admin/agent suben, reintentan y descartan.
-- El servicio de media (jobs) escribe como app_admin (BYPASSRLS, privilegios por defecto de 0003).
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.property_media
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.property_media', 'members', 'writers', 'writers', 'writers');
--> statement-breakpoint
-- Catálogo público (rol app_public): solo columnas públicas de archivos ya procesados.
-- Las URLs son públicas de todas formas (GET /media/*); nunca nombres originales ni errores.
GRANT SELECT (
  id, tenant_id, kind, status, url, thumb_key, poster_key, width, height, duration_ms
) ON public.property_media TO app_public;
--> statement-breakpoint
CREATE POLICY property_media_public_select ON public.property_media FOR SELECT TO app_public
USING (status = 'ready');
