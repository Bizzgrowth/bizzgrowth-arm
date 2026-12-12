-- fotos y videos que el asistente puede enviar por WhatsApp (`properties.assistant_media`).
--
-- La selección es SIEMPRE un subconjunto ordenado y sin repetidos de `images` ∪ `videos`: al quitar
-- una foto o un video de la propiedad (formulario, API, importación, cualquier rol) sale solo de la
-- selección, sin que nadie tenga que acordarse. Se filtra en vez de fallar para no romper los
-- guardados que solo cambian las fotos. RLS y permisos: los de `properties` (lee el equipo, edita
-- quien edita propiedades); `app_public` y `app_media` no reciben la columna.
CREATE FUNCTION public.property_assistant_media_subset() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF cardinality(NEW.assistant_media) > 0 THEN
    NEW.assistant_media := ARRAY(
      SELECT s.u
      FROM (
        SELECT t.u, min(t.ord) AS ord
        FROM unnest(NEW.assistant_media) WITH ORDINALITY AS t(u, ord)
        WHERE t.u = ANY (NEW.images) OR t.u = ANY (NEW.videos)
        GROUP BY t.u
      ) s
      ORDER BY s.ord
    );
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.property_assistant_media_subset() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER trg_properties_assistant_media
BEFORE INSERT OR UPDATE OF images, videos, assistant_media ON public.properties
FOR EACH ROW EXECUTE FUNCTION public.property_assistant_media_subset();
