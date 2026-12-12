-- Moderación de contenido: quién puede aprobar, qué ve el público y qué ofrece el asistente.

-- ============================================================================
-- ¿La inmobiliaria debe pasar por revisión antes de publicar?
--   strict  → siempre;  trusted → nunca;  auto → mientras le queden revisiones (primeras N).
-- Invoker (STABLE): app_user solo ve su propio tenant por RLS.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tenant_requires_review(p_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT coalesce((
    SELECT t.moderation_mode = 'strict'
        OR (t.moderation_mode = 'auto' AND t.moderation_reviews_remaining > 0)
    FROM public.tenants t
    WHERE t.id = p_tenant
  ), true)
$$;
--> statement-breakpoint

-- ============================================================================
-- Propiedades: la inmobiliaria (app_user) nunca se aprueba a sí misma.
--  INSERT: estado calculado aquí (revisión previa del tenant) salvo que la API ya pida
--          `pending` (texto dudoso); sin motivo ni revisor.
--  UPDATE: no puede pasar a `approved`/`rejected` ni tocar revisor/fecha; cambiar el contenido
--          de una rechazada la reenvía a revisión, y el de una aprobada también si el tenant
--          sigue en revisión previa. La plataforma (app_admin) decide sin restricciones.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.properties_moderation_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_content_changed boolean;
BEGIN
  IF current_user <> 'app_user' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.moderated_at := NULL;
    NEW.moderated_by := NULL;
    NEW.moderation_reason := NULL;
    IF NEW.moderation_status IS DISTINCT FROM 'pending' THEN
      NEW.moderation_status := CASE
        WHEN public.tenant_requires_review(NEW.tenant_id) THEN 'pending'
        ELSE 'approved'
      END;
    END IF;
    RETURN NEW;
  END IF;

  NEW.moderated_at := OLD.moderated_at;
  NEW.moderated_by := OLD.moderated_by;
  IF NEW.moderation_status IS DISTINCT FROM OLD.moderation_status
     AND NEW.moderation_status <> 'pending' THEN
    NEW.moderation_status := OLD.moderation_status;
  END IF;
  IF NEW.moderation_status <> 'pending' THEN
    NEW.moderation_reason := OLD.moderation_reason;
  END IF;

  v_content_changed :=
       NEW.title IS DISTINCT FROM OLD.title
    OR NEW.description IS DISTINCT FROM OLD.description
    OR NEW.property_type IS DISTINCT FROM OLD.property_type
    OR NEW.operation_type IS DISTINCT FROM OLD.operation_type
    OR NEW.price IS DISTINCT FROM OLD.price
    OR NEW.rent_price IS DISTINCT FROM OLD.rent_price
    OR NEW.amenities IS DISTINCT FROM OLD.amenities
    OR NEW.images IS DISTINCT FROM OLD.images
    OR NEW.videos IS DISTINCT FROM OLD.videos
    OR NEW.total_area IS DISTINCT FROM OLD.total_area
    OR NEW.built_area IS DISTINCT FROM OLD.built_area
    OR NEW.bedrooms IS DISTINCT FROM OLD.bedrooms
    OR NEW.bathrooms IS DISTINCT FROM OLD.bathrooms;
  IF v_content_changed THEN
    IF OLD.moderation_status = 'rejected'
       OR (OLD.moderation_status = 'approved' AND public.tenant_requires_review(NEW.tenant_id)) THEN
      NEW.moderation_status := 'pending';
      NEW.moderation_reason := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_properties_05_moderation BEFORE INSERT OR UPDATE ON public.properties
FOR EACH ROW EXECUTE FUNCTION public.properties_moderation_guard();
--> statement-breakpoint

-- ============================================================================
-- Multimedia: la clasificación y la decisión las escribe SOLO el servicio `media` o la
-- plataforma (app_admin). La inmobiliaria registra archivos siempre `pending`.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.property_media_moderation_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_user <> 'app_user' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.moderation_status := 'pending';
    NEW.moderation_score := NULL;
    NEW.moderation_reason := NULL;
    NEW.moderated_at := NULL;
    NEW.moderated_by := NULL;
  ELSE
    NEW.moderation_status := OLD.moderation_status;
    NEW.moderation_score := OLD.moderation_score;
    NEW.moderation_reason := OLD.moderation_reason;
    NEW.moderated_at := OLD.moderated_at;
    NEW.moderated_by := OLD.moderated_by;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_property_media_moderation BEFORE INSERT OR UPDATE ON public.property_media
FOR EACH ROW EXECUTE FUNCTION public.property_media_moderation_guard();
--> statement-breakpoint

-- ============================================================================
-- Catálogo público (app_public): solo propiedades APROBADAS y solo fotos/videos aprobados.
-- ============================================================================
GRANT SELECT (moderation_status) ON public.properties TO app_public;
--> statement-breakpoint
GRANT SELECT (moderation_status) ON public.property_media TO app_public;
--> statement-breakpoint
DROP POLICY IF EXISTS properties_public_select ON public.properties;
--> statement-breakpoint
CREATE POLICY properties_public_select ON public.properties FOR SELECT TO app_public
USING (
  status = 'active'
  AND moderation_status = 'approved'
  AND EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = properties.tenant_id)
);
--> statement-breakpoint
DROP POLICY IF EXISTS property_media_public_select ON public.property_media;
--> statement-breakpoint
CREATE POLICY property_media_public_select ON public.property_media FOR SELECT TO app_public
USING (
  status = 'ready'
  AND moderation_status = 'approved'
  AND EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = property_media.tenant_id)
);
--> statement-breakpoint
-- Misma lista de columnas (CREATE OR REPLACE no admite cambiarlas). `images`/`videos` filtran
-- los archivos procesados (`…/properties/<uuid>/image.webp|video.mp4`) que no estén listos y
-- aprobados: una foto en revisión nunca llega a la portada, al collage de ciudades ni al
-- sitemap aunque esté en el arreglo de la propiedad. URLs heredadas/externas pasan tal cual.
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
  p.is_featured, p.created_at, p.updated_at, p.location_precision
FROM public.properties p
JOIN public.tenants t ON t.id = p.tenant_id
WHERE p.status = 'active' AND p.moderation_status = 'approved';
--> statement-breakpoint

-- ============================================================================
-- Asistente (búsqueda del bot): nunca ofrece propiedades pendientes o rechazadas.
-- Misma firma y semántica que 0002 + el filtro de moderación.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.properties_flexible_filter(
  p_tenant_id uuid,
  p_operation_type text DEFAULT NULL,
  p_property_type text DEFAULT NULL,
  p_price_max numeric DEFAULT NULL,
  p_price_min numeric DEFAULT NULL,
  p_bedrooms_min integer DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_zone text DEFAULT NULL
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
$$;
--> statement-breakpoint
COMMENT ON COLUMN public.tenants.moderation_mode IS 'Revisión previa de publicaciones : auto (primeras N), trusted (de confianza), strict (siempre). Lo fija la plataforma.';
--> statement-breakpoint
COMMENT ON COLUMN public.properties.moderation_status IS 'approved | pending (revisión de la plataforma) | rejected (motivo en moderation_reason). Fuera del portal y del asistente salvo approved.';
--> statement-breakpoint
COMMENT ON COLUMN public.property_media.moderation_status IS 'pending | approved | review | rejected (clasificador local de contenido adulto + revisión de la plataforma).';
