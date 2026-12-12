-- (SEC-36): ubicación PUBLICABLE calculada por la base.
--
-- El rol del catálogo público (`app_public`) leía `address`, `latitude` y `longitude` exactas de
-- `properties`; solo el código (`publicCoordinates`, `toPublicProperty`) decidía qué se mostraba.
-- Aquí la base guarda, en columnas GENERADAS, lo único que se puede publicar:
--   - `public_address`: la dirección solo si la ubicación es `exact` (misma regla que el portal);
--   - `public_latitude/longitude`: el punto si es `exact`; si es aproximada, el CENTRO de la celda
--     fija de SEC-10 (`approximateCell` de `packages/contracts/src/geo-public.ts`).
-- 0266 quita a `app_public` las columnas exactas y la vista publica estas con los mismos nombres.
--
-- Mismo cálculo que contracts, en `float8` (IEEE 754, como JavaScript) y en el mismo orden de
-- operaciones, para que el centro coincida con el que la web dibuja en el panel. `%` de JS sobre
-- números se emula con `x - y * trunc(x / y)` (exacto en el rango de las coordenadas) y
-- `Math.round(n)` con `floor(n + 0.5)`. La API vuelve a aplicar `publicCoordinates` sobre el
-- centro y obtiene el mismo centro (cae en la misma celda).
--
-- Como las columnas `search_*` de 0250, quedan fuera del esquema Drizzle (ningún `select()` del
-- panel las devuelve) y dependen de funciones declaradas IMMUTABLE.

CREATE FUNCTION public.public_location_latitude(p_lat numeric, p_lng numeric, p_precision text)
RETURNS numeric
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN p_lat IS NULL OR p_lng IS NULL THEN NULL
    WHEN p_precision = 'exact' THEN p_lat
    ELSE (floor(c.lat * 1e4::float8 + 0.5::float8) / 1e4::float8)::numeric
  END
  FROM (
    SELECT least(90::float8, -90::float8 + (floor(
      (greatest(-90::float8, least(90::float8, p_lat::float8)) + 90::float8) / 0.004::float8
    ) + 0.5::float8) * 0.004::float8) AS lat
  ) c
$$;
--> statement-breakpoint
CREATE FUNCTION public.public_location_longitude(p_lat numeric, p_lng numeric, p_precision text)
RETURNS numeric
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN p_lat IS NULL OR p_lng IS NULL THEN NULL
    WHEN p_precision = 'exact' THEN p_lng
    ELSE (floor((cell.center - 180::float8) * 1e4::float8 + 0.5::float8) / 1e4::float8)::numeric
  END
  FROM (
    SELECT least(90::float8, -90::float8 + (floor(
      (greatest(-90::float8, least(90::float8, p_lat::float8)) + 90::float8) / 0.004::float8
    ) + 0.5::float8) * 0.004::float8) AS lat
  ) c
  CROSS JOIN LATERAL (
    SELECT 0.004::float8 / greatest(0.2::float8, cos(c.lat * pi() / 180::float8)) AS step
  ) s
  CROSS JOIN LATERAL (
    SELECT x - 360::float8 * trunc(x / 360::float8) AS norm
    FROM (SELECT y - 360::float8 * trunc(y / 360::float8) + 360::float8 AS x
          FROM (SELECT p_lng::float8 + 180::float8 AS y) a) b
  ) n
  CROSS JOIN LATERAL (
    SELECT x - 360::float8 * trunc(x / 360::float8) AS center
    FROM (SELECT y - 360::float8 * trunc(y / 360::float8) + 360::float8 AS x
          FROM (SELECT (floor(n.norm / s.step) + 0.5::float8) * s.step AS y) a) b
  ) cell
$$;
--> statement-breakpoint
COMMENT ON FUNCTION public.public_location_latitude(numeric, numeric, text) IS '(SEC-36): latitud publicable (exacta o centro de la celda de SEC-10, igual que approximateCell de contracts).';
--> statement-breakpoint
COMMENT ON FUNCTION public.public_location_longitude(numeric, numeric, text) IS '(SEC-36): longitud publicable (exacta o centro de la celda de SEC-10, igual que approximateCell de contracts).';
--> statement-breakpoint

-- Un solo ALTER TABLE: una sola reescritura de `properties` (bloqueo ACCESS EXCLUSIVE mientras dura).
ALTER TABLE public.properties
  ADD COLUMN public_address text GENERATED ALWAYS AS (
    CASE WHEN location_precision = 'exact' THEN nullif(btrim(address), '') END
  ) STORED,
  ADD COLUMN public_latitude numeric(10, 8) GENERATED ALWAYS AS (
    public.public_location_latitude(latitude, longitude, location_precision)::numeric(10, 8)
  ) STORED,
  ADD COLUMN public_longitude numeric(11, 8) GENERATED ALWAYS AS (
    public.public_location_longitude(latitude, longitude, location_precision)::numeric(11, 8)
  ) STORED;
--> statement-breakpoint
COMMENT ON COLUMN public.properties.public_address IS '(SEC-36): dirección publicable (solo con ubicación exacta). Generada; la lee app_public.';
--> statement-breakpoint
COMMENT ON COLUMN public.properties.public_latitude IS '(SEC-36): latitud publicable (exacta o centro de la celda de SEC-10). Generada; la lee app_public.';
--> statement-breakpoint
COMMENT ON COLUMN public.properties.public_longitude IS '(SEC-36): longitud publicable (exacta o centro de la celda de SEC-10). Generada; la lee app_public.';
