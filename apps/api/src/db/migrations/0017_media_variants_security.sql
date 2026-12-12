-- Versiones por ancho y video HLS: el catálogo público (app_public) lee también
-- las columnas nuevas de filas `ready` (son URLs públicas de todas formas, servidas por /media).
-- La API (app_user, RLS por tenant) y el servicio de media (app_admin) ya tienen privilegios
-- sobre la tabla completa.
GRANT SELECT (variants, hls_key) ON public.property_media TO app_public;
