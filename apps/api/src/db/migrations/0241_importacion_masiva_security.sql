-- importación masiva (CSV/Excel). Seguridad de lo creado en 0240.
--
-- 1. data_imports (una fila por archivo: mapeo, progreso, resultado y la declaración de
--    autorización de los leads): la ven y la escriben admin y asesor (writers, los roles que
--    importan); nadie la borra desde la API (cae con el tenant). app_report y app_public: nada.
-- 2. data_import_files (el archivo original, solo mientras hace falta): writers leen, insertan y
--    BORRAN (la API lo borra al terminar, fallar o cancelar); el mantenimiento purga los
--    borradores abandonados como app_admin.
-- 3. data_import_rejections (filas rechazadas para el CSV descargable): writers leen e insertan;
--    nadie las actualiza ni las borra desde la API (las purga el mantenimiento a los 30 días).
-- Las FK no pasan por RLS: un trigger exige que la importación de un archivo o de un rechazo sea
-- del MISMO tenant (SECURITY INVOKER: con app_user la consulta pasa por RLS).
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.data_imports
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
CREATE FUNCTION public.data_import_child_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.data_imports i WHERE i.id = NEW.import_id AND i.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION '%: la importación no pertenece al tenant', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER data_import_files_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, import_id
ON public.data_import_files FOR EACH ROW EXECUTE FUNCTION public.data_import_child_same_tenant();
--> statement-breakpoint
CREATE TRIGGER data_import_rejections_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, import_id
ON public.data_import_rejections FOR EACH ROW EXECUTE FUNCTION public.data_import_child_same_tenant();
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.data_imports', 'writers', 'writers', 'writers', 'none');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.data_import_files', 'writers', 'writers', 'none', 'writers');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.data_import_rejections', 'writers', 'writers', 'none', 'none');
--> statement-breakpoint
REVOKE ALL ON public.data_imports, public.data_import_files, public.data_import_rejections FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.data_imports, public.data_import_files, public.data_import_rejections FROM app_public, app_report;
--> statement-breakpoint
COMMENT ON TABLE public.data_imports IS 'Importaciones masivas (CSV/Excel) de propiedades, propietarios y leads: mapeo, progreso por lotes, resultado y la declaración de autorización de los leads (Ley 1581). Una en curso por tenant.';
--> statement-breakpoint
COMMENT ON TABLE public.data_import_files IS 'Archivo original de una importación; se borra al terminar, fallar o cancelar (borradores abandonados: 24 h).';
--> statement-breakpoint
COMMENT ON TABLE public.data_import_rejections IS 'Filas rechazadas de una importación (fila, motivo y valores originales) para el CSV descargable; se purgan a los 30 días.';
