-- Evidencia de autorizaciones de datos (Ley 1581 art. 9; Decreto 1377 de 2013 art. 7–8).
-- Solo inserción para TODOS los roles: la prueba de una autorización no se edita ni se borra.
--  - app_user: lee las de su inmobiliaria (cualquier rol; la API oculta IP y navegador a solo
--    lectura) y las registra quien escribe (formularios del portal y aviso del asistente corren
--    con el rol de sistema 'agent'); nadie actualiza ni borra.
--  - Filas sin tenant (autorizaciones ante la plataforma, p. ej. "Publica con nosotros"): ninguna
--    política las alcanza (tenant_id NULL nunca es el tenant actual); solo app_admin.
--  - app_admin: SELECT e INSERT (sin UPDATE/DELETE); app_report, app_public y app_media: nada.
--  - Trigger de guarda: rechaza UPDATE/DELETE incluso al dueño, salvo el borrado en cascada al
--    eliminar un tenant (lo ejecuta la FK: profundidad de trigger > 1).
SELECT public.apply_tenant_rls('public.consent_records', 'members', 'writers', 'none', 'none');
--> statement-breakpoint
REVOKE ALL ON public.consent_records FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.consent_records FROM app_public, app_report;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.consent_records FROM app_admin;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.consent_records TO app_admin;
--> statement-breakpoint
CREATE FUNCTION public.consent_records_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'consent_records es de solo inserción (%)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_consent_records_guard BEFORE UPDATE OR DELETE ON public.consent_records
FOR EACH ROW EXECUTE FUNCTION public.consent_records_guard();
--> statement-breakpoint
CREATE TRIGGER trg_consent_records_no_truncate BEFORE TRUNCATE ON public.consent_records
FOR EACH STATEMENT EXECUTE FUNCTION public.consent_records_guard();
--> statement-breakpoint
COMMENT ON TABLE public.consent_records IS 'Evidencia de autorizaciones de tratamiento de datos (Ley 1581): versión y SHA-256 del texto aceptado, documento y versión, fecha, IP, canal y referencia del titular. Solo inserción.';
