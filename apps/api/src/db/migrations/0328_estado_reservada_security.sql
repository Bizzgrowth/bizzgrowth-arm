-- La propiedad reservada SIGUE en el portal
-- (con su cinta, sin formularios de contacto); desaparecen solo las vendidas, arrendadas e
-- inactivas. app_public (portal, catálogo /p/:slug, SEO, sitemap, Guardados) ve `active` y
-- `reserved`; Wasi y el asistente siguen exigiendo `active` en su propia consulta.
--
-- SEC-36 intacto: no cambia ningún GRANT de columnas (app_public ya leía `status` desde 0003 y
-- sigue SIN `address/latitude/longitude`); la vista conserva las columnas `public_*`.

-- 0221 + `reserved` (ALTER POLICY: sin ventana sin política).
ALTER POLICY properties_public_select ON public.properties
  USING (status IN ('active', 'reserved') AND moderation_status = 'approved'
         AND tenant_id IN (SELECT t.id FROM public.tenants t));
--> statement-breakpoint
-- Igual que 0311 (vigente) + `status` AL FINAL (CREATE OR REPLACE VIEW solo admite columnas
-- nuevas al final) y el estado `reserved` en el WHERE, con el MISMO texto que el predicado de
-- los índices parciales del portal (0327), para que el planificador los siga usando.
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
  p.search_text, p.storage_rooms, p.status
FROM public.properties p
JOIN public.tenants t ON t.id = p.tenant_id
WHERE p.status IN ('active', 'reserved') AND p.moderation_status = 'approved';
