-- Inmobiliarias y usuarios. La 1 es la grande ("Carga Grande"); 2..200 son medianas.
-- 10 inmobiliarias sin portal (portal_enabled = false) para que el portal filtre de verdad.
INSERT INTO public.tenants (id, name, slug, settings, public_settings, plan, status, portal_enabled, created_at, updated_at)
SELECT carga.uid('t', t),
       CASE WHEN t = 1 THEN 'Carga Grande' ELSE 'Inmobiliaria Carga ' || lpad(t::text, 3, '0') END,
       'carga-' || lpad(t::text, 3, '0'),
       jsonb_build_object('timezone', 'America/Bogota'),
       jsonb_build_object(
         'city', carga.one(ARRAY['Bogotá','Medellín','Cali','Barranquilla','Cartagena','Bucaramanga'], t, 1),
         'whatsapp_contact', '+57300' || lpad(t::text, 7, '0'),
         'catalog_enabled', true,
         'show_prices', t % 17 <> 0),
       'esencial', 'active', t % 20 <> 0,
       (SELECT ahora FROM carga.ref) - interval '3 years',
       (SELECT ahora FROM carga.ref) - interval '1 day'
FROM generate_series(1, {{tenants}}) AS t;

-- Usuarios de Better Auth y su perfil de negocio: k = 1 administrador, el último solo lectura.
INSERT INTO auth."user" (id, name, email, email_verified, created_at, updated_at)
SELECT carga.user_id(t, k), 'Usuario ' || k || ' de ' || t,
       'u' || k || '@carga-' || lpad(t::text, 3, '0') || '.test', true,
       (SELECT ahora FROM carga.ref) - interval '3 years', (SELECT ahora FROM carga.ref) - interval '3 years'
FROM generate_series(1, {{tenants}}) AS t, LATERAL generate_series(1, carga.users_in(t)) AS k;

INSERT INTO public.users (id, tenant_id, email, full_name, phone, role, is_active, created_at, updated_at)
SELECT carga.user_id(t, k), carga.uid('t', t),
       'u' || k || '@carga-' || lpad(t::text, 3, '0') || '.test',
       carga.one(ARRAY['Ana','Luis','Marta','Jorge','Paula','Andrés','Camila','Diego'], t * 100 + k, 1)
         || ' ' || carga.one(ARRAY['Gómez','Rodríguez','Pérez','Martínez','López','Díaz','Torres'], t * 100 + k, 2),
       '+57310' || lpad((t * 100 + k)::text, 7, '0'),
       CASE WHEN k = 1 THEN 'admin' WHEN k = carga.users_in(t) THEN 'read_only' ELSE 'agent' END,
       true,
       (SELECT ahora FROM carga.ref) - interval '3 years', (SELECT ahora FROM carga.ref) - interval '3 years'
FROM generate_series(1, {{tenants}}) AS t, LATERAL generate_series(1, carga.users_in(t)) AS k;
