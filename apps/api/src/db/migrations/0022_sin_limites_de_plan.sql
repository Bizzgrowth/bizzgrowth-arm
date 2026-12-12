-- Sin límites de plan por defecto.
-- El trigger `trg_properties_20_plan_limit` se conserva (historial y orden de triggers), pero su
-- función ya no bloquea nunca: el límite de propiedades, si algún día se activa
-- (`PLAN_LIMITS_ENABLED=true`), lo aplica la API (`planGuard` → límites de `PLAN_CATALOG`), que sí
-- conoce el interruptor. `get_plan_property_limit` se mantiene (devuelve NULL = ilimitado).
CREATE OR REPLACE FUNCTION public.enforce_property_plan_limit() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN NEW;
END;
$$;
