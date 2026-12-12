-- Ayudantes del generador de carga (esquema temporal `carga`, se borra en 99-cierre.sql).
-- Todo es determinista: los "aleatorios" salen de hashint8 del índice de la fila, y los ids de
-- md5(tipo || índice). Mismo volumen = mismas filas (salvo la fecha de referencia, ver README).
DROP SCHEMA IF EXISTS carga CASCADE;
CREATE SCHEMA carga;

-- Fecha de referencia (inicio del día de la generación): las fechas se reparten hacia atrás y
-- hacia adelante de ella para que "últimos 30 días", "hoy" o "esta semana" tengan datos.
CREATE TABLE carga.ref AS SELECT date_trunc('day', now()) AS ahora;

-- Número pseudoaleatorio en [0, 1) para la fila `i` y la "semilla" `s` (columna).
CREATE FUNCTION carga.h(i bigint, s int) RETURNS float8
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT ((hashint8(i * 7919 + s * 104729) & 2147483647)::float8 / 2147483648.0) $$;

-- Entero pseudoaleatorio en [0, n).
CREATE FUNCTION carga.hn(i bigint, s int, n bigint) RETURNS bigint
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT floor(carga.h(i, s) * n)::bigint $$;

-- Id determinista por tipo de entidad e índice: md5(kind:i) con los bits de versión (4) y variante
-- (RFC 9562) fijados. el md5 "crudo" no es un UUID válido y la API rechaza (400) los ids de
-- las rutas que lo validan (ficha pública, documento SEO…). Mismo cálculo en entorno.ts y k6/lib.
CREATE FUNCTION carga.uid(kind text, i bigint) RETURNS uuid
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT (substr(h, 1, 12) || '4' || substr(h, 14, 3)
          || substr('89ab', ('x' || substr(h, 17, 1))::bit(4)::int % 4 + 1, 1) || substr(h, 18))::uuid
  FROM md5(kind || ':' || i::text) AS m(h)
$$;

-- Reparto por inmobiliaria: las `nbig` primeras filas son de la inmobiliaria grande (1) y el
-- resto se reparte en turno entre las 199 restantes (2..200).
CREATE FUNCTION carga.tenant_of(i bigint, nbig bigint) RETURNS int
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT CASE WHEN i <= nbig THEN 1 ELSE 2 + ((i - nbig - 1) % 199)::int END $$;

-- Posición (1..) de la fila dentro de su inmobiliaria.
CREATE FUNCTION carga.rank_of(i bigint, nbig bigint) RETURNS bigint
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT CASE WHEN i <= nbig THEN i ELSE (i - nbig - 1) / 199 + 1 END $$;

-- Inverso: índice global de la k-ésima fila de la inmobiliaria t.
CREATE FUNCTION carga.index_of(t int, k bigint, nbig bigint) RETURNS bigint
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT CASE WHEN t = 1 THEN k ELSE nbig + 1 + (k - 1) * 199 + (t - 2) END $$;

-- Cuántas filas tiene la inmobiliaria t (de un total n con nbig de la grande).
CREATE FUNCTION carga.count_in(t int, n bigint, nbig bigint) RETURNS bigint
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT CASE WHEN t = 1 THEN nbig ELSE (n - nbig - (t - 2) - 1) / 199 + 1 END $$;

-- Una fila al azar (determinista) de la inmobiliaria t: índice global.
CREATE FUNCTION carga.pick(t int, i bigint, s int, n bigint, nbig bigint) RETURNS bigint
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT carga.index_of(t, 1 + carga.hn(i, s, carga.count_in(t, n, nbig)), nbig) $$;

-- Elemento al azar de un arreglo de texto.
CREATE FUNCTION carga.one(arr text[], i bigint, s int) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT arr[1 + carga.hn(i, s, cardinality(arr))] $$;

-- Usuario (índice k) de la inmobiliaria t: la grande tiene 40, las demás 4.
CREATE FUNCTION carga.users_in(t int) RETURNS int
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT CASE WHEN t = 1 THEN 40 ELSE 4 END $$;

CREATE FUNCTION carga.user_id(t int, k int) RETURNS uuid
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT carga.uid('u', t::bigint * 1000 + k) $$;

-- Un usuario al azar de la inmobiliaria (sin el de solo lectura, que es el último).
CREATE FUNCTION carga.pick_user(t int, i bigint, s int) RETURNS uuid
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT carga.user_id(t, 1 + carga.hn(i, s, carga.users_in(t) - 1)::int) $$;
