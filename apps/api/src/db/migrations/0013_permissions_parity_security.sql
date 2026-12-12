-- Paridad de permisos (RLS alineada con la matriz de packages/contracts
-- (permissions.ts), auditoría a prueba de manipulación, cuotas por tenant y consultas de
-- disponibilidad al asesor. Ver docs/seguridad/PERMISOS.md.

-- ============================================================================
-- 1. RLS = matriz de permisos. La API responde 404 a quien no ve el recurso; la base tampoco
--    se lo entrega aunque una consulta llegue a ejecutarse con ese rol.
--    read_only: sin documentos, contactos excluidos ni canales de WhatsApp.
--    agent: sin automatizaciones, suscripción ni registros de notificaciones.
-- ============================================================================
SELECT public.apply_tenant_rls('public.documents', 'writers', 'writers', 'writers', 'writers');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.document_chunks', 'writers', 'writers', 'writers', 'writers');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.excluded_contacts', 'writers', 'writers', 'writers', 'writers');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.whatsapp_channels', 'writers', 'admins', 'admins', 'admins');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.tenant_automations', 'admins', 'admins', 'admins', 'admins');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.subscriptions', 'admins', 'none', 'none', 'none');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.notification_logs', 'admins', 'writers', 'none', 'none');
--> statement-breakpoint

-- ============================================================================
-- 2. audit_log a prueba de manipulación
--    a) Solo inserción para TODOS los roles de aplicación (app_user ya no tenía UPDATE/DELETE;
--       app_admin los tenía por los privilegios por defecto de 0003).
--    b) Trigger que rechaza UPDATE/DELETE/TRUNCATE incluso al dueño, salvo el borrado en
--       cascada al eliminar un tenant (lo ejecuta la FK: profundidad de trigger > 1).
--    c) Cadena de hash por tenant: chain_seq, prev_hash, row_hash = sha256(prev || fila).
--       NO usar INSERT … ON CONFLICT en audit_log: el trigger BEFORE avanza la cadena antes de
--       detectar el conflicto (la verificación lo marcaría como manipulación).
-- ============================================================================
REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_log FROM app_user, app_admin;
--> statement-breakpoint
CREATE FUNCTION public.audit_log_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_log es de solo inserción (%)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_audit_log_guard BEFORE UPDATE OR DELETE ON public.audit_log
FOR EACH ROW EXECUTE FUNCTION public.audit_log_guard();
--> statement-breakpoint
CREATE TRIGGER trg_audit_log_no_truncate BEFORE TRUNCATE ON public.audit_log
FOR EACH STATEMENT EXECUTE FUNCTION public.audit_log_guard();
--> statement-breakpoint
-- Hash de una fila (formato estable: fecha en UTC con microsegundos, jsonb canónico).
CREATE FUNCTION public.audit_row_hash(p_prev text, p_row public.audit_log) RETURNS text
LANGUAGE sql STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT encode(sha256(convert_to(concat_ws('|',
    p_prev,
    p_row.chain_seq::text,
    p_row.id::text,
    coalesce(p_row.tenant_id::text, ''),
    coalesce(p_row.actor_user_id::text, ''),
    p_row.actor_type,
    p_row.action,
    p_row.entity,
    coalesce(p_row.entity_id, ''),
    coalesce(p_row.diff::text, ''),
    coalesce(host(p_row.ip), ''),
    to_char(p_row.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')
  ), 'UTF8')), 'hex')
$$;
--> statement-breakpoint
-- Cabezas de cadena: solo las escribe el trigger (SECURITY DEFINER, dueño). RLS habilitada
-- y NO forzada (mismo patrón que tenant_counters); app_admin solo lee (verificación).
ALTER TABLE public.audit_chain_heads ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.audit_chain_heads FROM app_user, app_admin;
--> statement-breakpoint
GRANT SELECT ON public.audit_chain_heads TO app_admin;
--> statement-breakpoint
CREATE FUNCTION public.audit_log_chain() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_key text := coalesce(NEW.tenant_id::text, 'system');
  v_seq bigint;
  v_head text;
BEGIN
  INSERT INTO public.audit_chain_heads (chain_key, seq, head)
  VALUES (v_key, 0, repeat('0', 64))
  ON CONFLICT (chain_key) DO NOTHING;
  SELECT seq, head INTO v_seq, v_head
  FROM public.audit_chain_heads WHERE chain_key = v_key FOR UPDATE;
  NEW.chain_seq := v_seq + 1;
  NEW.prev_hash := v_head;
  NEW.row_hash := public.audit_row_hash(v_head, NEW);
  UPDATE public.audit_chain_heads SET seq = NEW.chain_seq, head = NEW.row_hash
  WHERE chain_key = v_key;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.audit_log_chain() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER trg_audit_log_chain BEFORE INSERT ON public.audit_log
FOR EACH ROW EXECUTE FUNCTION public.audit_log_chain();
--> statement-breakpoint
-- Verificación (la ejecuta app_admin, BYPASSRLS): recorre la cadena del tenant y devuelve
-- cuántas filas verificó y la primera posición rota (NULL = íntegra). Detecta filas
-- alteradas, borradas en medio o al final (la cabeza no coincide) e insertadas sin trigger.
CREATE FUNCTION public.verify_audit_chain(p_tenant uuid)
RETURNS TABLE (checked bigint, first_broken_seq bigint)
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  r public.audit_log;
  v_prev text := repeat('0', 64);
  v_n bigint := 0;
BEGIN
  FOR r IN
    SELECT * FROM public.audit_log
    WHERE tenant_id IS NOT DISTINCT FROM p_tenant AND chain_seq IS NOT NULL
    ORDER BY chain_seq
  LOOP
    IF r.chain_seq <> v_n + 1 OR r.prev_hash IS DISTINCT FROM v_prev
       OR r.row_hash IS DISTINCT FROM public.audit_row_hash(v_prev, r) THEN
      checked := v_n;
      first_broken_seq := v_n + 1;
      RETURN NEXT;
      RETURN;
    END IF;
    v_prev := r.row_hash;
    v_n := v_n + 1;
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM public.audit_chain_heads h
    WHERE h.chain_key = coalesce(p_tenant::text, 'system') AND (h.seq <> v_n OR h.head <> v_prev)
  ) THEN
    checked := v_n;
    first_broken_seq := v_n + 1;
    RETURN NEXT;
    RETURN;
  END IF;
  checked := v_n;
  first_broken_seq := NULL;
  RETURN NEXT;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.verify_audit_chain(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.verify_audit_chain(uuid) TO app_admin;
--> statement-breakpoint

-- ============================================================================
-- 3. Cuotas por tenant (peticiones de IA del panel por día UTC). Solo las incrementa la
--    función SECURITY DEFINER con el tenant del contexto RLS: un usuario no puede escribir
--    ni reiniciar su contador. RLS no forzada (la escribe el dueño); admin lee su consumo.
-- ============================================================================
SELECT public.apply_tenant_rls('public.tenant_usage', 'admins', 'none', 'none', 'none');
--> statement-breakpoint
ALTER TABLE public.tenant_usage NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE FUNCTION public.consume_tenant_quota(p_metric text, p_limit integer) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_tenant uuid := public.app_tenant_id();
  v_count integer;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'sin contexto de tenant' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_limit IS NOT NULL AND p_limit <= 0 THEN
    RETURN -1;
  END IF;
  INSERT INTO public.tenant_usage AS u (tenant_id, metric, period, count)
  VALUES (v_tenant, p_metric, (now() AT TIME ZONE 'UTC')::date, 1)
  ON CONFLICT (tenant_id, metric, period) DO UPDATE SET count = u.count + 1
    WHERE p_limit IS NULL OR u.count < p_limit
  RETURNING count INTO v_count;
  RETURN coalesce(v_count, -1);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consume_tenant_quota(text, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.consume_tenant_quota(text, integer) TO app_user;
--> statement-breakpoint

-- ============================================================================
-- 4. Consultas de disponibilidad al asesor: las registra el bot-gateway (contexto del
--    bot = rol agent); admin y agent las consultan; nadie las modifica ni borra.
-- ============================================================================
SELECT public.apply_tenant_rls('public.availability_inquiries', 'writers', 'writers', 'none', 'none');
