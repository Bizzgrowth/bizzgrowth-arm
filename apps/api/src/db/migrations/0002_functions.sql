-- Funciones y triggers de negocio (v2). Cada sentencia va separada por el marcador
-- de corte de drizzle-kit (el migrador ejecuta una sentencia por llamada).

-- ============================================================================
-- Contexto de la petición (GUC por transacción fijados por withTenant, src/db/tenant.ts)
-- ============================================================================
CREATE FUNCTION public.app_tenant_id() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE FUNCTION public.app_user_id() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE FUNCTION public.app_role() RETURNS text
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('app.role', true), '') $$;
--> statement-breakpoint
-- admin y agent escriben; read_only (o sin rol) nunca.
CREATE FUNCTION public.app_can_write() RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT coalesce(public.app_role() IN ('admin', 'agent'), false) $$;
--> statement-breakpoint
CREATE FUNCTION public.app_is_admin() RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT coalesce(public.app_role() = 'admin', false) $$;
--> statement-breakpoint

-- ============================================================================
-- updated_at automático en TODAS las tablas que lo tienen (v1 lo omitía en documents,
-- subscriptions, api_keys...). Tablas nuevas: crear el trigger en su migración.
-- ============================================================================
CREATE FUNCTION public.update_updated_at() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.table_schema, c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema IN ('public', 'auth')
      AND c.column_name = 'updated_at'
      AND t.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format(
      'CREATE TRIGGER set_updated_at BEFORE UPDATE ON %I.%I FOR EACH ROW EXECUTE FUNCTION public.update_updated_at()',
      r.table_schema, r.table_name
    );
  END LOOP;
END;
$$;
--> statement-breakpoint

-- ============================================================================
-- Contadores por tenant (código de propiedad y ticket de escalación)
-- INSERT ... ON CONFLICT DO UPDATE ... RETURNING toma un bloqueo de fila sobre
-- (tenant, kind): las inserciones concurrentes del mismo tenant se serializan y el
-- número es único y consecutivo (si la transacción se revierte, el contador también).
-- p_at_least: registra un código manual (no retrocede el contador).
-- ============================================================================
CREATE FUNCTION public.next_tenant_counter(p_tenant uuid, p_kind text, p_at_least integer DEFAULT NULL)
RETURNS integer
LANGUAGE sql VOLATILE
SET search_path = pg_catalog, public
AS $$
  INSERT INTO public.tenant_counters AS c (tenant_id, kind, value)
  VALUES (p_tenant, p_kind, coalesce(p_at_least, 1))
  ON CONFLICT (tenant_id, kind) DO UPDATE
    SET value = CASE WHEN p_at_least IS NULL THEN c.value + 1 ELSE greatest(c.value, p_at_least) END
  RETURNING value
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.next_tenant_counter(uuid, text, integer) FROM PUBLIC;
--> statement-breakpoint
-- Formato con mínimo 5 dígitos SIN truncar (v1 usaba lpad, que corta a partir de 100000).
CREATE FUNCTION public.format_counter(p_prefix text, p_value integer) RETURNS text
LANGUAGE sql IMMUTABLE
AS $$ SELECT p_prefix || CASE WHEN p_value < 100000 THEN lpad(p_value::text, 5, '0') ELSE p_value::text END $$;
--> statement-breakpoint
-- SECURITY DEFINER: solo para escribir en tenant_counters (tabla interna sin permisos para
-- app_user). Es función de trigger: no puede invocarse directamente.
CREATE FUNCTION public.generate_property_code() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.property_code IS NULL OR btrim(NEW.property_code) = '' THEN
    NEW.property_code := public.format_counter('PROP-', public.next_tenant_counter(NEW.tenant_id, 'property_code'));
  ELSIF NEW.property_code ~ '^PROP-[0-9]{1,9}$' THEN
    PERFORM public.next_tenant_counter(NEW.tenant_id, 'property_code', substring(NEW.property_code FROM 6)::integer);
  ELSE
    -- Código manual con otro formato: igual toma el bloqueo del contador para que el
    -- límite de plan (siguiente trigger) cuente con las inserciones concurrentes.
    PERFORM public.next_tenant_counter(NEW.tenant_id, 'property_code', 0);
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.set_escalation_ticket_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.ticket_number IS NULL OR btrim(NEW.ticket_number) = '' THEN
    NEW.ticket_number := public.format_counter('ESC-', public.next_tenant_counter(NEW.tenant_id, 'escalation_ticket'));
  ELSIF NEW.ticket_number ~ '^ESC-[0-9]{1,9}$' THEN
    PERFORM public.next_tenant_counter(NEW.tenant_id, 'escalation_ticket', substring(NEW.ticket_number FROM 5)::integer);
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.generate_property_code() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.set_escalation_ticket_number() FROM PUBLIC;
--> statement-breakpoint

-- ============================================================================
-- Límite de propiedades por plan. NULL = ilimitado (todos los planes vigentes).
-- Mantiene el mensaje de v1 que espera el frontend: 'Limite ... (N/M)'.
-- Se ejecuta DESPUÉS del trigger de código (orden alfabético: _10_ < _20_), que ya tomó
-- el bloqueo del contador: el conteo es correcto aun con inserciones concurrentes.
-- ============================================================================
CREATE FUNCTION public.get_plan_property_limit(p_plan text) RETURNS integer
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE p_plan
    WHEN 'esencial' THEN NULL
    WHEN 'premium' THEN NULL
    ELSE NULL
  END::integer
$$;
--> statement-breakpoint
CREATE FUNCTION public.enforce_property_plan_limit() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_plan text;
  v_limit integer;
  v_count integer;
BEGIN
  SELECT plan INTO v_plan FROM public.tenants WHERE id = NEW.tenant_id;
  v_limit := public.get_plan_property_limit(coalesce(v_plan, 'esencial'));
  IF v_limit IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT count(*)::integer INTO v_count FROM public.properties WHERE tenant_id = NEW.tenant_id;
  IF v_count >= v_limit THEN
    RAISE EXCEPTION 'Limite de propiedades alcanzado (%/%). Actualiza tu plan para crear mas.',
      v_count, v_limit
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_properties_10_code BEFORE INSERT ON public.properties
FOR EACH ROW EXECUTE FUNCTION public.generate_property_code();
--> statement-breakpoint
CREATE TRIGGER trg_properties_20_plan_limit BEFORE INSERT ON public.properties
FOR EACH ROW EXECUTE FUNCTION public.enforce_property_plan_limit();
--> statement-breakpoint
CREATE TRIGGER trg_escalations_ticket BEFORE INSERT ON public.escalations
FOR EACH ROW EXECUTE FUNCTION public.set_escalation_ticket_number();
--> statement-breakpoint

-- ============================================================================
-- Usuarios: un no-admin solo puede editar su propio perfil y nunca columnas privilegiadas.
-- ============================================================================
CREATE FUNCTION public.users_guard_privileged_columns() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_user = 'app_user' AND public.app_role() IS DISTINCT FROM 'admin' AND (
       NEW.id IS DISTINCT FROM OLD.id
    OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
    OR NEW.role IS DISTINCT FROM OLD.role
    OR NEW.is_active IS DISTINCT FROM OLD.is_active
    OR NEW.email IS DISTINCT FROM OLD.email
  ) THEN
    RAISE EXCEPTION 'Solo un administrador puede cambiar rol, estado, correo o tenant de un usuario'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_users_guard BEFORE UPDATE ON public.users
FOR EACH ROW EXECUTE FUNCTION public.users_guard_privileged_columns();
--> statement-breakpoint

-- ============================================================================
-- Búsqueda flexible de propiedades (misma semántica que v1):
--   status 'active'; ciudad con unaccent+ILIKE; zona contra zone|title|address;
--   precio contra rent_price si operation_type='rent', si no contra price;
--   orden is_featured DESC, created_at DESC (v2 agrega id DESC como desempate estable).
-- La base es una función SQL simple (se "inlinea" en las que la usan).
-- unaccent con diccionario explícito para no depender del search_path.
-- ============================================================================
CREATE FUNCTION public.properties_flexible_filter(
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
  p_offset integer DEFAULT 0
) RETURNS SETOF public.properties
LANGUAGE sql STABLE
AS $$
  SELECT f.*
  FROM public.properties_flexible_filter(
    p_tenant_id, p_operation_type, p_property_type, p_price_max, p_price_min,
    p_bedrooms_min, p_city, p_zone
  ) f
  ORDER BY f.is_featured DESC, f.created_at DESC, f.id DESC
  LIMIT p_limit OFFSET p_offset
$$;
--> statement-breakpoint
-- Total con los mismos filtros (evita la doble llamada de v1 para paginar).
CREATE FUNCTION public.search_properties_flexible_count(
  p_tenant_id uuid,
  p_operation_type text DEFAULT NULL,
  p_property_type text DEFAULT NULL,
  p_price_max numeric DEFAULT NULL,
  p_price_min numeric DEFAULT NULL,
  p_bedrooms_min integer DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_zone text DEFAULT NULL
) RETURNS bigint
LANGUAGE sql STABLE
AS $$
  SELECT count(*)
  FROM public.properties_flexible_filter(
    p_tenant_id, p_operation_type, p_property_type, p_price_max, p_price_min,
    p_bedrooms_min, p_city, p_zone
  )
$$;
--> statement-breakpoint

-- ============================================================================
-- RAG: fragmentos más similares (coseno) de documentos 'ready' del tenant.
-- SECURITY INVOKER: además del filtro explícito aplica RLS.
-- ============================================================================
CREATE FUNCTION public.match_documents(
  query_embedding public.vector,
  p_tenant_id uuid,
  match_threshold double precision DEFAULT 0.75,
  match_count integer DEFAULT 3
) RETURNS TABLE(id uuid, content text, similarity double precision)
LANGUAGE sql STABLE
AS $$
  SELECT
    dc.id,
    dc.content,
    1 - (dc.embedding OPERATOR(public.<=>) query_embedding) AS similarity
  FROM public.document_chunks dc
  JOIN public.documents d ON d.id = dc.document_id
  WHERE dc.tenant_id = p_tenant_id
    AND d.status = 'ready'
    AND 1 - (dc.embedding OPERATOR(public.<=>) query_embedding) > match_threshold
  ORDER BY dc.embedding OPERATOR(public.<=>) query_embedding
  LIMIT match_count
$$;
