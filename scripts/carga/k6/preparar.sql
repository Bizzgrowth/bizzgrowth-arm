-- Preparación de la base de carga para las pruebas HTTP. La corre `stack.sh preparar`
-- como superusuario del stack LOCAL inmo-carga (nunca en otra base). Variables de psql:
--   :hash          argon2id de CARGA_PASSWORD (mismo formato que src/lib/password.ts)
--   :secreto_hash  SHA-256 (hex) de WEBHOOK_SECRET, como `hashSecret` de los canales
-- Idempotente.

-- Mismo id que carga.uid (sql/00-ayudantes.sql): md5 como uuid v4.
CREATE FUNCTION pg_temp.uid(texto text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT (substr(h, 1, 12) || '4' || substr(h, 14, 3)
          || substr('89ab', ('x' || substr(h, 17, 1))::bit(4)::int % 4 + 1, 1) || substr(h, 18))::uuid
  FROM md5(texto) AS m(h)
$$;

-- 1) Contraseña para todos los usuarios de carga (u<k>@carga-<t>.test).
INSERT INTO auth.account (account_id, provider_id, user_id, password)
SELECT u.id::text, 'credential', u.id, :'hash'
FROM auth."user" u
WHERE u.email LIKE '%@carga-%.test'
  AND NOT EXISTS (SELECT 1 FROM auth.account a WHERE a.user_id = u.id AND a.provider_id = 'credential');
UPDATE auth.account SET password = :'hash'
WHERE provider_id = 'credential' AND user_id IN (SELECT id FROM auth."user" WHERE email LIKE '%@carga-%.test');

-- 2) Un canal de WhatsApp (Evolution) conectado por inmobiliaria, con id determinista
--    uid('canal-carga:<t>') para que k6 arme la URL del webhook. Sin credenciales propias: la API
--    usa EVOLUTION_API_URL / EVOLUTION_API_KEY del entorno (el Evolution simulado).
INSERT INTO public.whatsapp_channels (id, tenant_id, channel_type, provider, name, is_default, status,
                                      phone_number, connected_at, webhook_secret_hash, external_id)
SELECT pg_temp.uid('canal-carga:' || t), pg_temp.uid('t:' || t), 'whatsapp', 'evolution',
       'WhatsApp carga ' || lpad(t::text, 3, '0'), true, 'connected',
       '+57300' || lpad(t::text, 7, '0'), now(), :'secreto_hash', 'carga-' || lpad(t::text, 3, '0')
FROM generate_series(1, (SELECT count(*) FROM public.tenants WHERE slug LIKE 'carga-%')) AS t
ON CONFLICT (id) DO UPDATE SET webhook_secret_hash = excluded.webhook_secret_hash, status = 'connected';

-- 3) Eventos del outbox sintéticos pendientes (sin manejador o con datos incompletos): se dan por
--    procesados para que el despachador no gaste la API reintentándolos durante la medición.
UPDATE public.outbox_events SET processed_at = now() WHERE processed_at IS NULL AND dead_at IS NULL;

-- 4) Estadísticas al día tras los cambios.
ANALYZE auth.account;
ANALYZE public.whatsapp_channels;

SELECT (SELECT count(*) FROM auth.account WHERE provider_id = 'credential') AS cuentas,
       (SELECT count(*) FROM public.whatsapp_channels WHERE provider = 'evolution') AS canales;
