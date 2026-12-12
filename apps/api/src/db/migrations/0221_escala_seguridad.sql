-- (escala): `properties.has_public_image` = la propiedad tiene al menos UNA foto publicable
-- (URL externa, o procesada con su multimedia `ready` y aprobada: la misma regla con la que la
-- vista `public_catalog_properties` filtra `images`). Antes el portal recalculaba las fotos de
-- CADA fila (una consulta a property_media por foto, con la política de tenants en cada una)
-- para contar, filtrar y ordenar: 13 s por consulta con 300 000 propiedades.

-- Regla única (la usan los dos triggers). Invocador: app_user solo ve la multimedia de su tenant
-- (la de la fila que escribe), app_admin todo; dentro del trigger de multimedia corre como dueño.
CREATE FUNCTION public.property_has_public_image(p_tenant uuid, p_images text[]) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM unnest(p_images) AS u(url)
    WHERE u.url !~* '/properties/[0-9a-f-]{36}/(image\.webp|video\.mp4)$'
       OR EXISTS (
         SELECT 1 FROM public.property_media m
         WHERE m.tenant_id = p_tenant AND m.url = u.url
           AND m.status = 'ready' AND m.moderation_status = 'approved'
       )
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.property_has_public_image(uuid, text[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.property_has_public_image(uuid, text[]) TO app_user, app_admin;
--> statement-breakpoint

-- Al crear la propiedad o cambiar sus fotos se recalcula. Nadie lo fija a mano: si un UPDATE
-- trae otro valor (también el del trigger de multimedia), se recalcula igual.
CREATE FUNCTION public.properties_public_image_flag() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT'
     OR NEW.images IS DISTINCT FROM OLD.images
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.has_public_image IS DISTINCT FROM OLD.has_public_image THEN
    NEW.has_public_image := public.property_has_public_image(NEW.tenant_id, NEW.images);
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_properties_30_public_image BEFORE INSERT OR UPDATE ON public.properties
FOR EACH ROW EXECUTE FUNCTION public.properties_public_image_flag();
--> statement-breakpoint

-- Al cambiar el estado o la moderación de una foto/video (lo hace el servicio `media` como
-- app_media, sin permiso sobre `properties`, o la plataforma) se recalculan las propiedades de
-- ese tenant que la usan. SECURITY DEFINER (dueño) con políticas propias del dueño (abajo); solo
-- toca la columna del indicador (y `updated_at` por su trigger).
CREATE FUNCTION public.property_media_public_image_flag() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_tenant uuid;
  v_urls text[];
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_tenant := OLD.tenant_id;
    v_urls := ARRAY[OLD.url];
  ELSIF TG_OP = 'INSERT' THEN
    v_tenant := NEW.tenant_id;
    v_urls := ARRAY[NEW.url];
  ELSE
    IF NEW.status IS NOT DISTINCT FROM OLD.status
       AND NEW.moderation_status IS NOT DISTINCT FROM OLD.moderation_status
       AND NEW.url IS NOT DISTINCT FROM OLD.url THEN
      RETURN NULL;
    END IF;
    v_tenant := NEW.tenant_id;
    v_urls := ARRAY[NEW.url, OLD.url];
  END IF;
  UPDATE public.properties p
     SET has_public_image = NOT p.has_public_image
   WHERE p.tenant_id = v_tenant
     AND p.images && v_urls
     AND p.has_public_image IS DISTINCT FROM public.property_has_public_image(p.tenant_id, p.images);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.property_media_public_image_flag() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER trg_property_media_public_image AFTER INSERT OR UPDATE OR DELETE ON public.property_media
FOR EACH ROW EXECUTE FUNCTION public.property_media_public_image_flag();
--> statement-breakpoint

-- RLS está FORZADA también para el dueño: sin estas políticas el trigger de arriba (y el
-- relleno de abajo) verían 0 filas. El dueño ya podría desactivar RLS; la API nunca se conecta
-- con él (DATABASE_OWNER_URL vacía en la API).
CREATE POLICY properties_owner_select ON public.properties FOR SELECT TO inmo_owner USING (true);
--> statement-breakpoint
CREATE POLICY properties_owner_update ON public.properties FOR UPDATE TO inmo_owner USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY property_media_owner_select ON public.property_media FOR SELECT TO inmo_owner USING (true);
--> statement-breakpoint

-- Relleno sin tocar `updated_at` (el trigger lo marcaría como "editada ahora").
ALTER TABLE public.properties DISABLE TRIGGER set_updated_at;
--> statement-breakpoint
UPDATE public.properties p
   SET has_public_image = true
 WHERE cardinality(p.images) > 0 AND public.property_has_public_image(p.tenant_id, p.images);
--> statement-breakpoint
ALTER TABLE public.properties ENABLE TRIGGER set_updated_at;
--> statement-breakpoint

-- La vista pública expone el indicador (columna nueva al final; el resto igual que 0111).
GRANT SELECT (has_public_image) ON public.properties TO app_public;
--> statement-breakpoint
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
  p.is_featured, p.created_at, p.updated_at, p.location_precision, p.has_public_image
FROM public.properties p
JOIN public.tenants t ON t.id = p.tenant_id
WHERE p.status = 'active' AND p.moderation_status = 'approved';
--> statement-breakpoint

-- las políticas de app_public que exigen "inmobiliaria visible" pasan de un EXISTS
-- correlacionado (una búsqueda en tenants, con su política y su expresión regular, POR FILA:
-- 214 000 veces al contar el portal) a `tenant_id IN (subconsulta)`, que PostgreSQL evalúa UNA vez
-- en un hash. Misma semántica (tenant_id es NOT NULL; la política de tenants sigue aplicando
-- dentro de la subconsulta).
ALTER POLICY properties_public_select ON public.properties
  USING (status = 'active' AND moderation_status = 'approved'
         AND tenant_id IN (SELECT t.id FROM public.tenants t));
--> statement-breakpoint
ALTER POLICY property_media_public_select ON public.property_media
  USING (status = 'ready' AND moderation_status = 'approved'
         AND tenant_id IN (SELECT t.id FROM public.tenants t));
