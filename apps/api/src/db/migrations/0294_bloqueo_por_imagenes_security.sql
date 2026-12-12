-- Idea: el sistema detecta imágenes adultas; si detecta algo, cancela la publicación; si no, se
-- publica sin que nadie deba aprobar. Corrige una foto/video con
-- contenido adulto de ALTA confianza (`property_media.blocks_publication`, lo marca el servicio
-- `media`) impide publicar TODA propiedad que lo use: `properties.moderation_status = 'blocked'`.
-- Al quitarlo o reemplazarlo (o si la plataforma lo vuelve a mostrar) se publica SOLA, sin
-- aprobación humana. Lo mantiene SOLO la base; nadie lo fija a mano.
--
-- Todo lo publicable ya filtra `moderation_status = 'approved'` (vista `public_catalog_properties`,
-- políticas de app_public, índices parciales del portal, `properties_flexible_filter` del
-- asistente, Wasi y sitemap vía la vista): `blocked` queda fuera sin tocar ninguno.
-- La ocultación manual (`hidden`) manda sobre `blocked`: al volver a mostrarla se recalcula.

-- ============================================================================
-- Regla única: ¿la propiedad usa alguna foto/video que impide publicar? (por URL dentro del
-- tenant, como el resto de la multimedia; índice único `idx_property_media_tenant_url`).
-- Invocador: app_user solo ve la multimedia de su tenant (la de la fila que escribe), app_admin
-- todo; dentro del trigger de multimedia corre como dueño (política de 0221).
-- ============================================================================
CREATE FUNCTION public.property_has_blocking_media(p_tenant uuid, p_images text[], p_videos text[])
RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.property_media m
    WHERE m.tenant_id = p_tenant
      AND m.url = ANY (coalesce(p_images, '{}'::text[]) || coalesce(p_videos, '{}'::text[]))
      AND m.blocks_publication
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.property_has_blocking_media(uuid, text[], text[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.property_has_blocking_media(uuid, text[], text[]) TO app_user, app_admin;
--> statement-breakpoint

-- ============================================================================
-- Propiedades: al crearla, cambiar sus fotos/videos o su moderación se recalcula `approved` ↔
-- `blocked` (nunca toca `hidden`). Corre DESPUÉS de `trg_properties_05_moderation` (orden
-- alfabético), que ya impide a app_user cambiar `moderation_status`: aunque lo intente, aquí
-- se vuelve a calcular. Si la plataforma muestra de nuevo una oculta (`hidden` → `approved`) que
-- aún usa la foto, queda `blocked`.
-- ============================================================================
CREATE FUNCTION public.properties_publication_block() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.moderation_status IN ('approved', 'blocked') AND (
       TG_OP = 'INSERT'
    OR NEW.images IS DISTINCT FROM OLD.images
    OR NEW.videos IS DISTINCT FROM OLD.videos
    OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
    OR NEW.moderation_status IS DISTINCT FROM OLD.moderation_status) THEN
    NEW.moderation_status := CASE
      WHEN public.property_has_blocking_media(NEW.tenant_id, NEW.images, NEW.videos) THEN 'blocked'
      ELSE 'approved'
    END;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_properties_35_publication_block BEFORE INSERT OR UPDATE ON public.properties
FOR EACH ROW EXECUTE FUNCTION public.properties_publication_block();
--> statement-breakpoint

-- ============================================================================
-- Multimedia: cuando un archivo empieza o deja de impedir la publicación (lo clasifica el
-- servicio `media` como app_media, sin permiso sobre `properties`; lo vuelve a mostrar la
-- plataforma; la inmobiliaria lo borra), se recalculan las propiedades del tenant que lo usan.
-- SECURITY DEFINER (dueño) con las políticas del dueño de 0221 (+ la de outbox de abajo). Por
-- cada propiedad que cambia se pide la sincronización con Wasi/Notion (sale o vuelve), igual que
-- `requestExternalSyncWhere` de la API: el servicio `media` no puede escribir el outbox.
-- ============================================================================
CREATE FUNCTION public.property_media_publication_block() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_tenant uuid;
  v_urls text[];
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT OLD.blocks_publication THEN
      RETURN NULL;
    END IF;
    v_tenant := OLD.tenant_id;
    v_urls := ARRAY[OLD.url];
  ELSIF TG_OP = 'INSERT' THEN
    IF NOT NEW.blocks_publication THEN
      RETURN NULL;
    END IF;
    v_tenant := NEW.tenant_id;
    v_urls := ARRAY[NEW.url];
  ELSE
    IF NEW.blocks_publication IS NOT DISTINCT FROM OLD.blocks_publication
       AND (NOT NEW.blocks_publication OR NEW.url IS NOT DISTINCT FROM OLD.url) THEN
      RETURN NULL;
    END IF;
    v_tenant := NEW.tenant_id;
    v_urls := ARRAY[NEW.url, OLD.url];
  END IF;
  WITH changed AS (
    UPDATE public.properties p
       SET moderation_status = CASE WHEN p.moderation_status = 'blocked' THEN 'approved' ELSE 'blocked' END
     WHERE p.tenant_id = v_tenant
       AND (p.images && v_urls OR p.videos && v_urls)
       AND p.moderation_status IN ('approved', 'blocked')
       AND (p.moderation_status = 'blocked')
           IS DISTINCT FROM public.property_has_blocking_media(p.tenant_id, p.images, p.videos)
    RETURNING p.id, p.tenant_id
  )
  INSERT INTO public.outbox_events (tenant_id, type, payload)
  SELECT c.tenant_id, 'external_sync.requested',
         jsonb_build_object('entity', 'property', 'entityId', c.id)
    FROM changed c
   WHERE public.external_sync_wanted(c.tenant_id);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.property_media_publication_block() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER trg_property_media_publication_block
AFTER INSERT OR UPDATE OR DELETE ON public.property_media
FOR EACH ROW EXECUTE FUNCTION public.property_media_publication_block();
--> statement-breakpoint
-- El outbox tiene RLS FORZADA: el dueño (solo dentro del trigger de arriba) puede insertar
-- únicamente pedidos de sincronización externa.
CREATE POLICY outbox_events_owner_sync_insert ON public.outbox_events FOR INSERT TO inmo_owner
  WITH CHECK (type = 'external_sync.requested');
--> statement-breakpoint

-- ============================================================================
-- 0292 + app_user tampoco escribe `blocks_publication` (al registrar un archivo siempre
-- false; al actualizarlo, el valor anterior).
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
    NEW.alert_status := NULL;
    NEW.alert_reviewed_at := NULL;
    NEW.alert_reviewed_by := NULL;
    NEW.blocks_publication := false;
  ELSE
    NEW.moderation_status := OLD.moderation_status;
    NEW.moderation_score := OLD.moderation_score;
    NEW.moderation_reason := OLD.moderation_reason;
    NEW.moderated_at := OLD.moderated_at;
    NEW.moderated_by := OLD.moderated_by;
    NEW.alert_status := OLD.alert_status;
    NEW.alert_reviewed_at := OLD.alert_reviewed_at;
    NEW.alert_reviewed_by := OLD.alert_reviewed_by;
    NEW.blocks_publication := OLD.blocks_publication;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- ============================================================================
-- Datos (idempotente): lo que el filtro ya ocultó por contenido adulto de alta confianza (sin
-- revisor humano y con probabilidad ≥ 0,8, el umbral de rechazo por defecto) pasa a impedir la
-- publicación; el trigger de multimedia deja `blocked` sus propiedades. `property_media` tiene
-- RLS FORZADA sin política de UPDATE para el dueño: se quita FORCE solo dentro de esta
-- migración (como 0252; el migrador aplica todo en UNA transacción). Sin tocar `updated_at`.
-- ============================================================================
ALTER TABLE public.property_media NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.property_media DISABLE TRIGGER set_updated_at;
--> statement-breakpoint
ALTER TABLE public.properties DISABLE TRIGGER set_updated_at;
--> statement-breakpoint
-- Hallazgo de los UPDATE de multimedia de 0291 (pasos 5 y 6) no tocaron ninguna fila por
-- esta misma RLS forzada (el dueño solo tiene política de SELECT, 0221). El paso 5 no tenía filas
-- (si no, el CHECK nuevo de 0291 habría fallado); el 6 se repite aquí (idempotente): lo oculto
--  sin alerta → alerta sin revisar (filtro) o revisada (plataforma).
UPDATE public.property_media SET
  alert_status = CASE WHEN moderated_by IS NULL THEN 'open' ELSE 'reviewed' END,
  alert_reviewed_at = CASE WHEN moderated_by IS NULL THEN NULL ELSE moderated_at END,
  alert_reviewed_by = moderated_by
WHERE moderation_status = 'rejected' AND alert_status IS NULL;
--> statement-breakpoint
UPDATE public.property_media SET blocks_publication = true
WHERE moderation_status = 'rejected' AND moderated_by IS NULL
  AND moderation_score >= 0.8 AND NOT blocks_publication;
--> statement-breakpoint
ALTER TABLE public.properties ENABLE TRIGGER set_updated_at;
--> statement-breakpoint
ALTER TABLE public.property_media ENABLE TRIGGER set_updated_at;
--> statement-breakpoint
ALTER TABLE public.property_media FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

COMMENT ON COLUMN public.properties.moderation_status IS 'approved (publicada) | hidden (ocultada a mano por la plataforma, motivo en moderation_reason) | blocked (usa una foto/video con blocks_publication; la base la publica sola al quitarlo). Fuera del portal y del asistente salvo approved.';
--> statement-breakpoint
COMMENT ON COLUMN public.property_media.blocks_publication IS 'Contenido adulto de alta confianza (filtro automático): las propiedades que usen esta URL no se publican (blocked). La ocultación manual no bloquea; volver a mostrar lo quita.';
