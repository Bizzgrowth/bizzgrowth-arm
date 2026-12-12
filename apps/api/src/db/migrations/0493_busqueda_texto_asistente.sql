-- El asistente busca también por TEXTO LIBRE
-- («Reserva del Molino», «el 305», «mirador chia»). Nuevo parámetro `p_text` (al final y con
-- DEFAULT NULL) en la búsqueda flexible: misma semántica que 0111 + cada palabra del texto debe
-- aparecer en `search_text` (0250: título, descripción, zona, ciudad y código, ya sin tildes ni
-- mayúsculas; NUNCA la dirección). Los números van como PALABRA COMPLETA («305» no encuentra
-- «3050» ni un precio «$305.000»); el resto, «contiene» con `search_like_pattern` (comodines del
-- usuario escapados). El texto llega como parámetro: nada de SQL concatenado. Solo activas y
-- publicadas, como siempre (regla del portal); SECURITY INVOKER: además aplica la RLS.
--
-- Con un parámetro nuevo con DEFAULT, la firma vieja y la nueva serían ambiguas al llamarlas:
-- se reemplazan (DROP + CREATE en la misma transacción de la migración).
DROP FUNCTION public.search_properties_flexible(uuid, text, text, numeric, numeric, integer, text, text, integer, integer);
--> statement-breakpoint
DROP FUNCTION public.search_properties_flexible_count(uuid, text, text, numeric, numeric, integer, text, text);
--> statement-breakpoint
DROP FUNCTION public.properties_flexible_filter(uuid, text, text, numeric, numeric, integer, text, text);
--> statement-breakpoint
CREATE FUNCTION public.properties_flexible_filter(
  p_tenant_id uuid,
  p_operation_type text DEFAULT NULL,
  p_property_type text DEFAULT NULL,
  p_price_max numeric DEFAULT NULL,
  p_price_min numeric DEFAULT NULL,
  p_bedrooms_min integer DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_zone text DEFAULT NULL,
  p_text text DEFAULT NULL
) RETURNS SETOF public.properties
LANGUAGE sql STABLE
AS $$
  SELECT p.*
  FROM public.properties p
  WHERE p.tenant_id = p_tenant_id
    AND p.status = 'active'
    AND p.moderation_status = 'approved'
    AND (p_operation_type IS NULL OR p.operation_type = p_operation_type)
    AND (p_property_type IS NULL OR p.property_type = p_property_type)
    AND (p_bedrooms_min IS NULL OR p.bedrooms >= p_bedrooms_min)
    AND (p_city IS NULL OR public.unaccent('public.unaccent'::regdictionary, lower(p.city))
         ILIKE '%' || public.unaccent('public.unaccent'::regdictionary, lower(p_city)) || '%')
    AND (p_zone IS NULL
         OR public.unaccent('public.unaccent'::regdictionary, lower(p.zone))
            ILIKE '%' || public.unaccent('public.unaccent'::regdictionary, lower(p_zone)) || '%'
         OR public.unaccent('public.unaccent'::regdictionary, lower(p.title))
            ILIKE '%' || public.unaccent('public.unaccent'::regdictionary, lower(p_zone)) || '%'
         OR public.unaccent('public.unaccent'::regdictionary, lower(p.address))
            ILIKE '%' || public.unaccent('public.unaccent'::regdictionary, lower(p_zone)) || '%')
    AND (p_price_max IS NULL
         OR (p.operation_type = 'rent' AND p.rent_price <= p_price_max)
         OR (p.operation_type <> 'rent' AND p.price <= p_price_max))
    AND (p_price_min IS NULL
         OR (p.operation_type = 'rent' AND p.rent_price >= p_price_min)
         OR (p.operation_type <> 'rent' AND p.price >= p_price_min))
    AND (p_text IS NULL OR NOT EXISTS (
          SELECT 1
          FROM regexp_split_to_table(public.search_normalize(p_text), '\s+') AS w(term)
          WHERE w.term <> ''
            AND NOT CASE
              WHEN w.term ~ '^[0-9]+$' THEN p.search_text ~ ('\m' || w.term || '\M')
              ELSE p.search_text LIKE public.search_like_pattern(w.term)
            END))
$$;
--> statement-breakpoint
CREATE FUNCTION public.search_properties_flexible(
  p_tenant_id uuid,
  p_operation_type text DEFAULT NULL,
  p_property_type text DEFAULT NULL,
  p_price_max numeric DEFAULT NULL,
  p_price_min numeric DEFAULT NULL,
  p_bedrooms_min integer DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_zone text DEFAULT NULL,
  p_limit integer DEFAULT 5,
  p_offset integer DEFAULT 0,
  p_text text DEFAULT NULL
) RETURNS SETOF public.properties
LANGUAGE sql STABLE
AS $$
  SELECT f.*
  FROM public.properties_flexible_filter(
    p_tenant_id, p_operation_type, p_property_type, p_price_max, p_price_min,
    p_bedrooms_min, p_city, p_zone, p_text
  ) f
  ORDER BY f.is_featured DESC, f.created_at DESC, f.id DESC
  LIMIT p_limit OFFSET p_offset
$$;
--> statement-breakpoint
CREATE FUNCTION public.search_properties_flexible_count(
  p_tenant_id uuid,
  p_operation_type text DEFAULT NULL,
  p_property_type text DEFAULT NULL,
  p_price_max numeric DEFAULT NULL,
  p_price_min numeric DEFAULT NULL,
  p_bedrooms_min integer DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_zone text DEFAULT NULL,
  p_text text DEFAULT NULL
) RETURNS bigint
LANGUAGE sql STABLE
AS $$
  SELECT count(*)
  FROM public.properties_flexible_filter(
    p_tenant_id, p_operation_type, p_property_type, p_price_max, p_price_min,
    p_bedrooms_min, p_city, p_zone, p_text
  )
$$;
