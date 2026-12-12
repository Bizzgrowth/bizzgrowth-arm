-- el portal (app_public) publica la cantidad de depósitos (cuarto útil, `storage_rooms`,
-- 0310). app_user y app_report ya tienen permisos de tabla completa sobre `properties`; app_public
-- lee por columnas (SEC-36): se concede SOLO la nueva, sin tocar address/latitude/longitude.
GRANT SELECT (storage_rooms) ON public.properties TO app_public;
--> statement-breakpoint
-- Igual que 0266 (vigente) + `storage_rooms` AL FINAL: CREATE OR REPLACE VIEW solo admite
-- columnas nuevas al final, con la misma lista, orden y tipos de antes. La ubicación sigue
-- saliendo de las columnas `public_*` (SEC-36).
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
  p.search_text, p.storage_rooms
FROM public.properties p
JOIN public.tenants t ON t.id = p.tenant_id
WHERE p.status = 'active' AND p.moderation_status = 'approved';
