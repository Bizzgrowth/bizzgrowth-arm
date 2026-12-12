-- (SEC-36): app_public (portal, catálogo /p/:slug, SEO, sitemap, Wasi) solo lee lo publicable.
--
-- 1. Ubicación: sin `address`, `latitude` ni `longitude` de la tabla base. Lee las columnas
--    generadas de 0265 (`public_address` solo con ubicación exacta; `public_latitude/longitude`
--    con el centro de la celda de SEC-10 si es aproximada). La vista conserva sus nombres de
--    columna (`address`, `latitude`, `longitude`): la API no cambia.
-- 2. Inmobiliarias con el catálogo apagado (`public_settings.catalog_enabled = false`) dejan de
--    ser visibles para app_public; con ellas, sus propiedades y su multimedia (sus políticas
--    hacen `tenant_id IN (SELECT … FROM tenants)`, que aplica esta política). Sin la clave =
--    encendido, como `publicSettingsSchema` (`catalog_enabled` por defecto true).
REVOKE SELECT (address, latitude, longitude) ON public.properties FROM app_public;
--> statement-breakpoint
GRANT SELECT (public_address, public_latitude, public_longitude) ON public.properties TO app_public;
--> statement-breakpoint
-- 0165 + catálogo encendido (ALTER POLICY: sin ventana sin política).
ALTER POLICY tenants_public_select ON public.tenants
  USING (
    status = 'active'
    AND portal_enabled
    AND public.tenant_has_public_contact(public_settings)
    AND (public_settings -> 'catalog_enabled') IS DISTINCT FROM 'false'::jsonb
  );
--> statement-breakpoint
-- Misma lista, orden y tipos de columnas que 0250 (CREATE OR REPLACE no admite cambiarlos);
-- solo cambia el origen de address/latitude/longitude.
CREATE OR REPLACE VIEW public.public_catalog_properties WITH (security_invoker = true) AS
SELECT
  p.id, p.tenant_id, t.slug AS tenant_slug, p.property_code, p.title, p.description,
  p.property_type, p.operation_type, p.is_for_sale, p.is_for_rent, p.price, p.rent_price,
  p.admin_fee, p.currency, p.public_address AS address, p.city, p.state, p.country, p.zone,
  p.public_latitude AS latitude, p.public_longitude AS longitude, p.bedrooms, p.bathrooms,
  p.parking_spots, p.total_area, p.built_area, p.year_built, p.stratum, p.amenities,
  ARRAY(
    SELECT u.url FROM unnest(p.images) WITH ORDINALITY AS u(url, ord)
    WHERE u.url !~* '/properties/[0-9a-f-]{36}/(image\.webp|video\.mp4)$'
       OR EXISTS (
         SELECT 1 FROM public.property_media m
         WHERE m.tenant_id = p.tenant_id AND m.url = u.url
           AND m.status = 'ready' AND m.moderation_status = 'approved'
       )
    ORDER BY u.ord
  ) AS images,
  ARRAY(
    SELECT u.url FROM unnest(p.videos) WITH ORDINALITY AS u(url, ord)
    WHERE u.url !~* '/properties/[0-9a-f-]{36}/(image\.webp|video\.mp4)$'
       OR EXISTS (
         SELECT 1 FROM public.property_media m
         WHERE m.tenant_id = p.tenant_id AND m.url = u.url
           AND m.status = 'ready' AND m.moderation_status = 'approved'
       )
    ORDER BY u.ord
  ) AS videos,
  p.is_featured, p.created_at, p.updated_at, p.location_precision, p.has_public_image,
  p.search_text
FROM public.properties p
JOIN public.tenants t ON t.id = p.tenant_id
WHERE p.status = 'active' AND p.moderation_status = 'approved';
