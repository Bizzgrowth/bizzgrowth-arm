-- Seguridad: permisos mínimos, Row Level Security, rol de reportes y catálogo público.
-- Requiere que existan los roles app_user, app_admin, app_report y app_public (los crea
-- el runner `src/db/migrate.ts` en su fase bootstrap). Ver docs/arquitectura/BASE-DE-DATOS.md.
--
-- Modelo: la API abre cada transacción como `app_user` (NOBYPASSRLS) y fija
--   app.tenant_id / app.user_id / app.role  (set_config(..., true) = local a la transacción).
-- Sin app.tenant_id las políticas no devuelven filas. `app_admin` (BYPASSRLS) solo para
-- auth, registro, webhooks antes de conocer el tenant y jobs de sistema.
-- Ninguna política es para PUBLIC: todas llevan `TO <rol>` explícito (falla de v1).

-- ============================================================================
-- Esquemas
-- ============================================================================
REVOKE ALL ON SCHEMA public FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO app_user, app_admin, app_report, app_public;
--> statement-breakpoint
REVOKE ALL ON SCHEMA auth FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA auth TO app_admin;
--> statement-breakpoint

-- ============================================================================
-- app_admin: DML completo (BYPASSRLS). También para tablas futuras del dueño.
-- ============================================================================
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_admin;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_admin;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA auth TO app_admin;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_admin;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO app_admin;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA auth GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_admin;
--> statement-breakpoint

-- ============================================================================
-- Ayudante reutilizable para tablas de tenant (también en migraciones futuras).
-- Niveles: 'members' (cualquier rol del tenant), 'writers' (admin|agent),
--          'admins' (admin), 'none' (sin permiso ni política para app_user).
-- Habilita y FUERZA RLS, revoca todo a app_user y concede solo lo necesario.
-- Políticas: <tabla>_app_<select|insert|update|delete>, siempre TO app_user.
-- ============================================================================
CREATE FUNCTION public.apply_tenant_rls(
  p_table regclass,
  p_select text DEFAULT 'members',
  p_insert text DEFAULT 'writers',
  p_update text DEFAULT 'writers',
  p_delete text DEFAULT 'writers',
  p_tenant_column name DEFAULT 'tenant_id'
) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $fn$
DECLARE
  v_rel text := (SELECT relname FROM pg_class WHERE oid = p_table);
  v_tenant text := format('%I = (SELECT public.app_tenant_id())', p_tenant_column);
  v_cmd text;
  v_level text;
  v_cond text;
  v_policy text;
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', p_table);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', p_table);
  EXECUTE format('REVOKE ALL ON %s FROM app_user', p_table);

  FOR v_cmd, v_level IN
    SELECT * FROM (VALUES ('select', p_select), ('insert', p_insert),
                          ('update', p_update), ('delete', p_delete)) AS x(cmd, lvl)
  LOOP
    v_policy := v_rel || '_app_' || v_cmd;
    EXECUTE format('DROP POLICY IF EXISTS %I ON %s', v_policy, p_table);
    CONTINUE WHEN v_level = 'none';

    v_cond := v_tenant || CASE v_level
      WHEN 'members' THEN ''
      WHEN 'writers' THEN ' AND (SELECT public.app_can_write())'
      WHEN 'admins' THEN ' AND (SELECT public.app_is_admin())'
    END;
    IF v_cond IS NULL THEN
      RAISE EXCEPTION 'apply_tenant_rls: nivel inválido "%" para %', v_level, v_cmd;
    END IF;

    EXECUTE format('GRANT %s ON %s TO app_user', upper(v_cmd), p_table);
    IF v_cmd = 'insert' THEN
      EXECUTE format('CREATE POLICY %I ON %s FOR INSERT TO app_user WITH CHECK (%s)',
                     v_policy, p_table, v_cond);
    ELSIF v_cmd = 'update' THEN
      EXECUTE format('CREATE POLICY %I ON %s FOR UPDATE TO app_user USING (%s) WITH CHECK (%s)',
                     v_policy, p_table, v_cond, v_cond);
    ELSE
      EXECUTE format('CREATE POLICY %I ON %s FOR %s TO app_user USING (%s)',
                     v_policy, p_table, upper(v_cmd), v_cond);
    END IF;
  END LOOP;
END;
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.apply_tenant_rls(regclass, text, text, text, text, name) FROM PUBLIC;
--> statement-breakpoint

-- ============================================================================
-- Matriz de permisos de app_user (select, insert, update, delete)
-- ============================================================================
-- Tenant: cada usuario ve solo el suyo; solo admin lo edita (y solo columnas no sensibles:
-- `plan` lo cambia el sistema/Stripe). Alta y baja de tenants: solo app_admin.
SELECT public.apply_tenant_rls('public.tenants', 'members', 'none', 'admins', 'none', 'id');
--> statement-breakpoint
REVOKE UPDATE ON public.tenants FROM app_user;
--> statement-breakpoint
GRANT UPDATE (name, slug, logo_url, settings, public_settings, bot_prompt) ON public.tenants TO app_user;
--> statement-breakpoint

-- Usuarios: admin gestiona; cada usuario con permiso de escritura edita su propio perfil
-- (el trigger trg_users_guard bloquea rol/estado/correo/tenant para no-admin).
SELECT public.apply_tenant_rls('public.users', 'members', 'admins', 'none', 'admins');
--> statement-breakpoint
GRANT UPDATE ON public.users TO app_user;
--> statement-breakpoint
CREATE POLICY users_app_update ON public.users FOR UPDATE TO app_user
USING (tenant_id = (SELECT public.app_tenant_id())
       AND ((SELECT public.app_is_admin()) OR (id = (SELECT public.app_user_id()) AND (SELECT public.app_can_write()))))
WITH CHECK (tenant_id = (SELECT public.app_tenant_id())
       AND ((SELECT public.app_is_admin()) OR (id = (SELECT public.app_user_id()) AND (SELECT public.app_can_write()))));
--> statement-breakpoint

-- Negocio: lectura para todo el tenant, escritura admin|agent, borrado según criticidad.
SELECT public.apply_tenant_rls('public.properties', 'members', 'writers', 'writers', 'admins');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.leads', 'members', 'writers', 'writers', 'admins');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.owners');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.owner_availability');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.conversations');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.messages');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.conversation_context');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.lead_property_views');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.appointments');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.escalations');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.escalation_attachments');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.documents');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.document_chunks');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.excluded_contacts');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.consignments', 'members', 'writers', 'writers', 'admins');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.notification_logs', 'members', 'writers', 'none', 'none');
--> statement-breakpoint

-- Configuración y datos sensibles: solo admin.
SELECT public.apply_tenant_rls('public.tenant_automations', 'members', 'admins', 'admins', 'admins');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.whatsapp_channels', 'members', 'admins', 'admins', 'admins');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.api_keys', 'admins', 'admins', 'admins', 'admins');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.integration_settings', 'admins', 'admins', 'admins', 'admins');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.subscriptions', 'members', 'none', 'none', 'none');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.audit_log', 'admins', 'writers', 'none', 'none');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.pending_messages', 'admins', 'none', 'admins', 'none');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.monitor_process_logs', 'admins', 'none', 'none', 'none');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.monitor_test_runs', 'admins', 'admins', 'admins', 'none');
--> statement-breakpoint

-- Chat del dashboard: aislado por tenant Y usuario. Excepción documentada: read_only también
-- guarda/borra su propio historial (es su conversación personal, no datos del negocio).
ALTER TABLE public.dashboard_chat_messages ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.dashboard_chat_messages FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.dashboard_chat_messages FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.dashboard_chat_messages TO app_user;
--> statement-breakpoint
CREATE POLICY dashboard_chat_messages_app_select ON public.dashboard_chat_messages FOR SELECT TO app_user
USING (tenant_id = (SELECT public.app_tenant_id()) AND user_id = (SELECT public.app_user_id()));
--> statement-breakpoint
CREATE POLICY dashboard_chat_messages_app_insert ON public.dashboard_chat_messages FOR INSERT TO app_user
WITH CHECK (tenant_id = (SELECT public.app_tenant_id()) AND user_id = (SELECT public.app_user_id()));
--> statement-breakpoint
CREATE POLICY dashboard_chat_messages_app_delete ON public.dashboard_chat_messages FOR DELETE TO app_user
USING (tenant_id = (SELECT public.app_tenant_id()) AND user_id = (SELECT public.app_user_id()));
--> statement-breakpoint

-- Solo sistema (app_admin): RLS forzada sin políticas => app_user no accede.
ALTER TABLE public.inbound_dedup ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.inbound_dedup FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.spam_numbers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.spam_numbers FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- tenant_counters: RLS habilitada pero NO forzada: la escriben los triggers SECURITY DEFINER
-- (dueño inmo_owner). Ningún rol de aplicación tiene permisos directos salvo app_admin.
ALTER TABLE public.tenant_counters ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- ============================================================================
-- app_report: rol NOLOGIN para el chat text-to-SQL del dashboard. app_user hace
-- `SET LOCAL ROLE app_report` dentro de una transacción READ ONLY (src/db/ops/report-query.ts).
-- Solo SELECT sobre tablas de negocio de la lista blanca; nunca api_keys,
-- whatsapp_channels, integration_settings, audit_log, auth.* ni columnas secretas
-- (appointments.approval_token). RLS también aplica (por app.tenant_id).
-- ============================================================================
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['properties', 'leads', 'conversations', 'messages', 'owners',
                           'owner_availability', 'lead_property_views', 'escalations', 'users']
  LOOP
    EXECUTE format('GRANT SELECT ON public.%I TO app_report', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO app_report USING (tenant_id = (SELECT public.app_tenant_id()))',
      t || '_report_select', t);
  END LOOP;
END;
$$;
--> statement-breakpoint
DO $$
DECLARE
  v_cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO v_cols
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'appointments' AND column_name <> 'approval_token';
  EXECUTE format('GRANT SELECT (%s) ON public.appointments TO app_report', v_cols);
END;
$$;
--> statement-breakpoint
CREATE POLICY appointments_report_select ON public.appointments FOR SELECT TO app_report
USING (tenant_id = (SELECT public.app_tenant_id()));
--> statement-breakpoint

-- ============================================================================
-- Catálogo público (sin anon, sin SECURITY DEFINER):
-- vistas security_invoker leídas por el rol NOLOGIN app_public (app_user hace
-- `SET LOCAL ROLE app_public`, ver src/db/ops/public-catalog.ts). app_public solo tiene
-- SELECT sobre las columnas públicas de las tablas base y políticas propias:
-- tenants (sin settings/bot_prompt/plan), propiedades activas, teléfono del admin activo
-- (contacto de WhatsApp del catálogo, igual que v1).
-- ============================================================================
GRANT SELECT (id, name, slug, logo_url, public_settings) ON public.tenants TO app_public;
--> statement-breakpoint
CREATE POLICY tenants_public_select ON public.tenants FOR SELECT TO app_public USING (true);
--> statement-breakpoint
GRANT SELECT (
  id, tenant_id, property_code, title, description, property_type, operation_type,
  is_for_sale, is_for_rent, price, rent_price, admin_fee, currency, address, city, state,
  country, zone, latitude, longitude, bedrooms, bathrooms, parking_spots, total_area,
  built_area, year_built, stratum, amenities, images, videos, status, is_featured,
  created_at, updated_at
) ON public.properties TO app_public;
--> statement-breakpoint
CREATE POLICY properties_public_select ON public.properties FOR SELECT TO app_public
USING (status = 'active');
--> statement-breakpoint
GRANT SELECT (tenant_id, phone, role, is_active, created_at) ON public.users TO app_public;
--> statement-breakpoint
CREATE POLICY users_public_select ON public.users FOR SELECT TO app_public
USING (role = 'admin' AND is_active);
--> statement-breakpoint
CREATE VIEW public.public_catalog_tenants WITH (security_invoker = true) AS
SELECT
  t.id,
  t.name,
  t.slug,
  t.logo_url,
  t.public_settings,
  coalesce(
    nullif(t.public_settings ->> 'whatsapp_contact', ''),
    (SELECT u.phone FROM public.users u
      WHERE u.tenant_id = t.id AND u.role = 'admin' AND u.is_active AND u.phone IS NOT NULL
      ORDER BY u.created_at
      LIMIT 1)
  ) AS contact_phone
FROM public.tenants t;
--> statement-breakpoint
CREATE VIEW public.public_catalog_properties WITH (security_invoker = true) AS
SELECT
  p.id, p.tenant_id, t.slug AS tenant_slug, p.property_code, p.title, p.description,
  p.property_type, p.operation_type, p.is_for_sale, p.is_for_rent, p.price, p.rent_price,
  p.admin_fee, p.currency, p.address, p.city, p.state, p.country, p.zone, p.latitude,
  p.longitude, p.bedrooms, p.bathrooms, p.parking_spots, p.total_area, p.built_area,
  p.year_built, p.stratum, p.amenities, p.images, p.videos, p.is_featured,
  p.created_at, p.updated_at
FROM public.properties p
JOIN public.tenants t ON t.id = p.tenant_id
WHERE p.status = 'active';
--> statement-breakpoint
GRANT SELECT ON public.public_catalog_tenants, public.public_catalog_properties TO app_public;
