-- Búsqueda de texto rápida con volumen SIN tocar la RLS (ver docs/arquitectura/ESCALA.md §4.7).
--
-- Antes cada búsqueda calculaba `unaccent(lower(campo1 || … || campoN)) ILIKE '%x%'` en CADA fila
-- del tenant (0,5–0,9 s con 170 000 leads / 50 000 propiedades). Bajo RLS los índices de trigramas
-- no sirven (ILIKE, unaccent y || no son LEAKPROOF: el planificador evalúa la política antes que
-- el filtro y no puede usar el predicado del usuario como condición de índice).
--
-- Decisión: el texto de búsqueda ya normalizado (minúsculas y sin tildes) se guarda en una
-- columna GENERADA por fila y la consulta compara con `LIKE` (sin unaccent ni lower por fila):
-- la política de RLS NO cambia, no hay funciones LEAKPROOF nuevas ni SECURITY DEFINER.
-- En leads y propietarios (textos cortos) la columna va además al final de los índices del
-- listado (migración 0251): el filtro se evalúa sobre el índice, sin leer la tabla.
--
-- Los campos se unen con chr(31) (que nadie escribe): `texto LIKE '%x%'` equivale al OR de un
-- LIKE por campo (nunca cruza dos campos), .

-- unaccent es STABLE (su diccionario podría cambiar); el envoltorio se declara IMMUTABLE para
-- poder usarlo en columnas generadas. Si algún día cambian las reglas de `unaccent`, recalcular
-- las columnas (ALTER TABLE … ALTER COLUMN … SET EXPRESSION AS (…) con la misma expresión).
CREATE FUNCTION public.search_normalize(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT public.unaccent('public.unaccent'::regdictionary, lower(p_text))
$$;
--> statement-breakpoint
-- Patrón LIKE para "contiene", normalizado y con los comodines del usuario escapados DESPUÉS de
-- normalizar (así ninguna regla de unaccent puede introducir un comodín).
CREATE FUNCTION public.search_like_pattern(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT '%' || replace(replace(replace(public.search_normalize(p_text), '\', '\\'), '%', '\%'), '_', '\_') || '%'
$$;
--> statement-breakpoint
COMMENT ON FUNCTION public.search_normalize(text) IS 'Minúsculas y sin tildes (unaccent) para las columnas search_* y los patrones de búsqueda.';
--> statement-breakpoint
COMMENT ON FUNCTION public.search_like_pattern(text) IS 'Patrón LIKE "contiene" normalizado y con %, _ y \ escapados.';
--> statement-breakpoint

-- leads: nombre, correo, teléfono y @usuario. Tope de 600 caracteres: la columna va en índices
-- btree (máx. ~2,7 kB por entrada); con los topes de la API (nombre 120, correo 254…) nunca se
-- alcanza, y así un dato fuera de norma no puede romper una escritura.
ALTER TABLE public.leads ADD COLUMN search_text text GENERATED ALWAYS AS (
  left(public.search_normalize(
    coalesce(name, '') || chr(31) || coalesce(email, '') || chr(31) || coalesce(phone, '')
    || chr(31) || coalesce(channel_handle, '')
  ), 600)
) STORED;
--> statement-breakpoint
-- propietarios: nombre, correo y teléfono (mismo tope por el mismo motivo).
ALTER TABLE public.owners ADD COLUMN search_text text GENERATED ALWAYS AS (
  left(public.search_normalize(
    coalesce(name, '') || chr(31) || coalesce(email, '') || chr(31) || coalesce(phone, '')
  ), 600)
) STORED;
--> statement-breakpoint
-- propiedades: los campos PÚBLICOS (título, descripción, zona, ciudad y código; lo que busca el
-- portal) y, aparte, la dirección (solo el panel: puede ser privada). Sin tope: no va en índices.
ALTER TABLE public.properties ADD COLUMN search_text text GENERATED ALWAYS AS (
  public.search_normalize(
    coalesce(title, '') || chr(31) || coalesce(description, '') || chr(31) || coalesce(zone, '')
    || chr(31) || coalesce(city, '') || chr(31) || coalesce(property_code, '')
  )
) STORED;
--> statement-breakpoint
ALTER TABLE public.properties ADD COLUMN search_address text GENERATED ALWAYS AS (
  public.search_normalize(address)
) STORED;
--> statement-breakpoint
-- escalaciones: ticket, motivo y quien reporta (el nombre y teléfono del lead salen de leads.search_text).
ALTER TABLE public.escalations ADD COLUMN search_text text GENERATED ALWAYS AS (
  public.search_normalize(
    coalesce(ticket_number, '') || chr(31) || coalesce(reason, '') || chr(31) || coalesce(reporter_name, '')
  )
) STORED;
--> statement-breakpoint

-- Portal y catálogo: app_public lee solo columnas concedidas; `search_text` de propiedades solo
-- contiene campos que ya ve (NUNCA la dirección: `search_address` no se concede).
GRANT SELECT (search_text) ON public.properties TO app_public;
--> statement-breakpoint
-- Misma definición que 0221 con la columna nueva al final (CREATE OR REPLACE no admite otra cosa).
CREATE OR REPLACE VIEW public.public_catalog_properties WITH (security_invoker = true) AS
SELECT
  p.id, p.tenant_id, t.slug AS tenant_slug, p.property_code, p.title, p.description,
  p.property_type, p.operation_type, p.is_for_sale, p.is_for_rent, p.price, p.rent_price,
  p.admin_fee, p.currency, p.address, p.city, p.state, p.country, p.zone, p.latitude,
  p.longitude, p.bedrooms, p.bathrooms, p.parking_spots, p.total_area, p.built_area,
  p.year_built, p.stratum, p.amenities,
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
