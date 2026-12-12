-- Seguridad del outbox de eventos de dominio.
-- app_user solo puede INSERTAR eventos de su tenant (roles con escritura); no puede leerlos,
-- modificarlos ni borrarlos. El worker de integraciones los procesa como app_admin
-- (BYPASSRLS, con permisos por ALTER DEFAULT PRIVILEGES de 0003).
SELECT public.apply_tenant_rls('public.outbox_events', 'none', 'writers', 'none', 'none');
