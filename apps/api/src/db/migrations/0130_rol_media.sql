-- Rol propio del servicio `media` (SEC-14).
-- Antes usaba app_admin (BYPASSRLS y DML sobre TODAS las tablas) en el proceso que abre archivos
-- no confiables con ffmpeg/libvips. `app_media` (LOGIN, NOBYPASSRLS, NOINHERIT; lo crea el
-- bootstrap del migrador con la contraseña de DATABASE_MEDIA_URL) solo puede:
--   - property_media: leer, registrar y actualizar (conversión, versiones, moderación). Sin borrar.
--   - properties: leer tenant_id e images (relleno de fotos heredadas sin registro).
--   - pgboss: USAGE del esquema. Las tablas de pg-boss son de app_admin: sus permisos (solo las
--     colas media-*, con RLS) los concede la API al arrancar (src/jobs/media-access.ts).
-- Nada más: ni users, leads, conversaciones, credenciales, auth.* ni set_config.
-- Las políticas son `USING (true)` porque es un servicio de sistema entre inmobiliarias (como
-- antes), pero limitado a estas dos tablas; los triggers de moderación lo tratan igual que a
-- app_admin (`current_user <> 'app_user'`).
GRANT USAGE ON SCHEMA public TO app_media;
--> statement-breakpoint
GRANT USAGE ON SCHEMA pgboss TO app_media;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.property_media TO app_media;
--> statement-breakpoint
CREATE POLICY property_media_media_select ON public.property_media FOR SELECT TO app_media
USING (true);
--> statement-breakpoint
CREATE POLICY property_media_media_insert ON public.property_media FOR INSERT TO app_media
WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY property_media_media_update ON public.property_media FOR UPDATE TO app_media
USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT (tenant_id, images) ON public.properties TO app_media;
--> statement-breakpoint
CREATE POLICY properties_media_select ON public.properties FOR SELECT TO app_media
USING (true);
