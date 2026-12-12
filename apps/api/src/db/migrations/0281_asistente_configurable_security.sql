-- asistente configurable. Seguridad de lo creado en 0280 (ASISTENTE-CONFIGURABLE.md §4.2).
--
-- 1. assistant_configs (borrador + puntero a la publicada): solo el administrador del tenant lo
--    lee y lo escribe (`assistant:configure`); nadie lo borra (cascada con el tenant).
-- 2. assistant_config_versions: INMUTABLE. El administrador lee y crea versiones; nadie las
--    actualiza ni las borra, tampoco app_admin ni el dueño (trigger de guarda). Excepciones del
--    trigger, solo dentro de una acción referencial (profundidad > 1): el borrado en cascada al
--    eliminar el tenant y `created_by → NULL` al borrar al usuario autor (FK ON DELETE SET NULL).
-- 3. El pipeline del asistente corre con el rol de sistema `agent` (sin usuario) y NO puede leer
--    esas tablas: usa `assistant_runtime_config()` / `assistant_published_version_id()`
--    (SECURITY DEFINER del dueño, con políticas de lectura propias acotadas al tenant de la
--    transacción), que devuelven SOLO la versión publicada de `app_tenant_id()`: nunca el
--    borrador ni el historial. EXECUTE solo para app_user (no app_report ni app_public: el chat
--    de reportes no la alcanza).
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.assistant_configs
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.assistant_configs', 'admins', 'admins', 'admins', 'none');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.assistant_config_versions', 'admins', 'admins', 'none', 'none');
--> statement-breakpoint
REVOKE ALL ON public.assistant_configs, public.assistant_config_versions FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.assistant_configs, public.assistant_config_versions FROM app_public, app_report;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.assistant_config_versions FROM app_admin;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.assistant_config_versions TO app_admin;
--> statement-breakpoint
CREATE FUNCTION public.assistant_config_versions_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.created_by IS NULL
       AND (to_jsonb(NEW) - 'created_by') = (to_jsonb(OLD) - 'created_by') THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'assistant_config_versions es de solo inserción (%)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_assistant_config_versions_guard BEFORE UPDATE OR DELETE ON public.assistant_config_versions
FOR EACH ROW EXECUTE FUNCTION public.assistant_config_versions_guard();
--> statement-breakpoint
CREATE TRIGGER trg_assistant_config_versions_no_truncate BEFORE TRUNCATE ON public.assistant_config_versions
FOR EACH STATEMENT EXECUTE FUNCTION public.assistant_config_versions_guard();
--> statement-breakpoint
DO $$
BEGIN
  EXECUTE format(
    'CREATE POLICY assistant_configs_owner_runtime ON public.assistant_configs FOR SELECT TO %I USING (tenant_id = (SELECT public.app_tenant_id()))',
    current_user
  );
  EXECUTE format(
    'CREATE POLICY assistant_config_versions_owner_runtime ON public.assistant_config_versions FOR SELECT TO %I USING (tenant_id = (SELECT public.app_tenant_id()))',
    current_user
  );
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.assistant_published_version_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT c.published_version_id
  FROM public.assistant_configs c
  WHERE c.tenant_id = public.app_tenant_id()
$$;
--> statement-breakpoint
CREATE FUNCTION public.assistant_runtime_config()
RETURNS TABLE (version_id uuid, number integer, schema_version smallint, config jsonb)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT v.id, v.number, v.schema_version, v.config
  FROM public.assistant_configs c
  JOIN public.assistant_config_versions v
    ON v.tenant_id = c.tenant_id AND v.id = c.published_version_id
  WHERE c.tenant_id = public.app_tenant_id()
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.assistant_published_version_id() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.assistant_runtime_config() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.assistant_published_version_id() TO app_user;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.assistant_runtime_config() TO app_user;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.assistant_config_versions_guard() FROM PUBLIC;
--> statement-breakpoint
COMMENT ON TABLE public.assistant_configs IS 'Borrador de la configuración del asistente (revisión para concurrencia optimista) y puntero a la versión publicada. Solo admin.';
--> statement-breakpoint
COMMENT ON TABLE public.assistant_config_versions IS 'Versiones publicadas del asistente (número por tenant, autor, fecha, nota obligatoria). Inmutables: solo inserción.';
