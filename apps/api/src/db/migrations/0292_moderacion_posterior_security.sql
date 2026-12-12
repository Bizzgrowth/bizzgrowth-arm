-- Post-moderación. Todo se publica al instante; el filtro
-- solo deja ALERTAS. La única retención es la ocultación MANUAL de la plataforma (propiedad
-- `hidden`) y, automática, la foto/video con contenido adulto de alta confianza (`rejected`,
-- solo ese archivo). Sin revisión previa de inmobiliarias nuevas (columnas borradas en 0291).

-- ============================================================================
-- Propiedades: la inmobiliaria (app_user) nunca oculta, muestra ni revisa alertas.
--  INSERT: siempre publicada (salvo la copia de una oculta, que hereda la ocultación); alerta
--          como mucho `open` (nunca `reviewed`); sin revisor.
--  UPDATE: no toca la ocultación, su motivo ni su revisor. Puede abrir o limpiar alertas (la API
--          las recalcula al editar) pero no marcarlas revisadas. Si edita el CONTENIDO de una
--          propiedad oculta, vuelve a la lista de alertas de la plataforma (`open`).
-- La plataforma (app_admin) y los procesos del sistema deciden sin restricciones.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.properties_moderation_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_user <> 'app_user' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.moderated_at := NULL;
    NEW.moderated_by := NULL;
    IF NEW.moderation_status IS DISTINCT FROM 'hidden' THEN
      NEW.moderation_status := 'approved';
      NEW.moderation_reason := NULL;
    END IF;
    IF NEW.alert_status = 'reviewed' THEN
      NEW.alert_status := 'open';
    END IF;
    NEW.alert_reviewed_at := NULL;
    NEW.alert_reviewed_by := NULL;
    RETURN NEW;
  END IF;

  NEW.moderation_status := OLD.moderation_status;
  NEW.moderation_reason := OLD.moderation_reason;
  NEW.moderated_at := OLD.moderated_at;
  NEW.moderated_by := OLD.moderated_by;
  IF NEW.alert_status = 'reviewed' AND OLD.alert_status IS DISTINCT FROM 'reviewed' THEN
    NEW.alert_status := OLD.alert_status;
  END IF;
  IF OLD.moderation_status = 'hidden' AND (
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
    OR NEW.bathrooms IS DISTINCT FROM OLD.bathrooms) THEN
    NEW.alert_status := 'open';
  END IF;
  IF NEW.alert_status IS NOT DISTINCT FROM OLD.alert_status THEN
    NEW.alert_reviewed_at := OLD.alert_reviewed_at;
    NEW.alert_reviewed_by := OLD.alert_reviewed_by;
  ELSE
    NEW.alert_reviewed_at := NULL;
    NEW.alert_reviewed_by := NULL;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Revisión previa de inmobiliarias nuevas: ya no existe.
DROP FUNCTION IF EXISTS public.tenant_requires_review(uuid);
--> statement-breakpoint

-- ============================================================================
-- Multimedia: la clasificación, la ocultación y la revisión de la alerta las escriben SOLO el
-- servicio `media` o la plataforma (app_admin). La inmobiliaria registra archivos `pending`.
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
  ELSE
    NEW.moderation_status := OLD.moderation_status;
    NEW.moderation_score := OLD.moderation_score;
    NEW.moderation_reason := OLD.moderation_reason;
    NEW.moderated_at := OLD.moderated_at;
    NEW.moderated_by := OLD.moderated_by;
    NEW.alert_status := OLD.alert_status;
    NEW.alert_reviewed_at := OLD.alert_reviewed_at;
    NEW.alert_reviewed_by := OLD.alert_reviewed_by;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

COMMENT ON COLUMN public.properties.moderation_status IS 'approved (publicada, siempre al crearla) | hidden (ocultada a mano por la plataforma, motivo en moderation_reason). Fuera del portal y del asistente solo si hidden .';
--> statement-breakpoint
COMMENT ON COLUMN public.properties.alert_status IS 'Alertas del filtro para la plataforma : open (sin revisar) | reviewed | null (sin alertas). No retienen la publicación.';
--> statement-breakpoint
COMMENT ON COLUMN public.property_media.moderation_status IS 'pending (sin analizar) | approved (publicable, también con alerta) | rejected (oculta: contenido adulto de alta confianza u ocultada a mano).';
--> statement-breakpoint
COMMENT ON COLUMN public.property_media.alert_status IS 'Alerta para la plataforma : open (sin revisar) | reviewed | null.';
