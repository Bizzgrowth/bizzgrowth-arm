-- Leads del bot fuera de plan y webhooks salientes: seguridad de lo nuevo.

-- ============================================================================
-- 1. Avisos de cuota de leads: una sola vez por mes y umbral. Solo la función SECURITY
--    DEFINER escribe (tenant del contexto RLS); devuelve true si el umbral es NUEVO (hay que
--    avisar). `tenant_usage` sigue sin escritura directa para app_user.
-- ============================================================================
CREATE FUNCTION public.record_usage_alert(p_metric text, p_period date, p_level integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_tenant uuid := public.app_tenant_id();
  v_level integer;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'sin contexto de tenant' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_metric <> 'lead_quota_alert' OR p_level IS NULL OR p_level <= 0 THEN
    RAISE EXCEPTION 'aviso de uso inválido' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  INSERT INTO public.tenant_usage AS u (tenant_id, metric, period, count)
  VALUES (v_tenant, p_metric, p_period, p_level)
  ON CONFLICT (tenant_id, metric, period) DO UPDATE SET count = p_level
    WHERE u.count < p_level
  RETURNING count INTO v_level;
  RETURN v_level IS NOT NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_usage_alert(text, date, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_usage_alert(text, date, integer) TO app_user;
--> statement-breakpoint

-- ============================================================================
-- 2. Webhooks salientes: solo admin (como las API keys). El despachador escribe como
--    app_admin (BYPASSRLS, privilegios por defecto de 0003).
-- ============================================================================
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.webhook_endpoints
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.webhook_endpoints', 'admins', 'admins', 'admins', 'admins');
--> statement-breakpoint
-- Entregas: admin las consulta, crea (envío de prueba) y reprograma (reenviar); nadie las borra
-- desde la aplicación (las purga el mantenimiento).
SELECT public.apply_tenant_rls('public.webhook_deliveries', 'admins', 'admins', 'admins', 'none');
