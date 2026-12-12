-- Contacto público obligatorio de las inmobiliarias.
-- Una inmobiliaria solo se publica en el portal / catálogo si tiene un número de contacto válido
-- (E.164): su WhatsApp (`public_settings.whatsapp_contact`) o, si no tiene WhatsApp, su teléfono
-- de llamadas (`public_settings.contact_phone`). Sin él, la política de `app_public` sobre
-- `tenants` no la deja ver, y por herencia (las políticas de properties/property_media consultan
-- `tenants`) tampoco sus propiedades, fotos ni videos: ni el portal, ni `/p/:slug`, ni el sitemap.
-- Aditiva: sin columnas nuevas (el contacto vive en el jsonb `public_settings` que ya expone la vista).

-- Mismo criterio que `normalizePhone`/`publicContactOf` de contracts (E.164: + y 8 a 15 dígitos).
CREATE OR REPLACE FUNCTION public.tenant_has_public_contact(p_public_settings jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(p_public_settings ->> 'whatsapp_contact', '') ~ '^\+[1-9][0-9]{7,14}$'
      OR coalesce(p_public_settings ->> 'contact_phone', '') ~ '^\+[1-9][0-9]{7,14}$'
$$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.tenant_has_public_contact(jsonb) TO app_public, app_user, app_admin, app_report;
--> statement-breakpoint

-- Hasta hoy, sin WhatsApp propio el portal usaba el teléfono del primer administrador. Para no
-- despublicar a nadie por sorpresa, ese número (si es válido) pasa a ser su WhatsApp de contacto
-- explícito; el resto queda sin contacto y el panel les avisa para que lo completen.
UPDATE public.tenants t
SET public_settings = jsonb_set(
  coalesce(t.public_settings, '{}'::jsonb), '{whatsapp_contact}',
  to_jsonb((SELECT u.phone FROM public.users u
    WHERE u.tenant_id = t.id AND u.role = 'admin' AND u.is_active
      AND u.phone ~ '^\+[1-9][0-9]{7,14}$'
    ORDER BY u.created_at LIMIT 1))
)
WHERE NOT public.tenant_has_public_contact(t.public_settings)
  AND EXISTS (SELECT 1 FROM public.users u
    WHERE u.tenant_id = t.id AND u.role = 'admin' AND u.is_active
      AND u.phone ~ '^\+[1-9][0-9]{7,14}$');
--> statement-breakpoint

DROP POLICY IF EXISTS tenants_public_select ON public.tenants;
--> statement-breakpoint
CREATE POLICY tenants_public_select ON public.tenants FOR SELECT TO app_public
USING (status = 'active' AND portal_enabled AND public.tenant_has_public_contact(public_settings));
--> statement-breakpoint

-- Misma lista de columnas (CREATE OR REPLACE no admite cambiarlas): `contact_phone` es el número
-- de contacto público (WhatsApp, o teléfono si no tiene), SIN recurrir al teléfono de ningún usuario.
CREATE OR REPLACE VIEW public.public_catalog_tenants WITH (security_invoker = true) AS
SELECT
  t.id,
  t.name,
  t.slug,
  t.logo_url,
  t.public_settings,
  CASE
    WHEN t.public_settings ->> 'whatsapp_contact' ~ '^\+[1-9][0-9]{7,14}$'
      THEN t.public_settings ->> 'whatsapp_contact'
    WHEN t.public_settings ->> 'contact_phone' ~ '^\+[1-9][0-9]{7,14}$'
      THEN t.public_settings ->> 'contact_phone'
  END AS contact_phone
FROM public.tenants t;
--> statement-breakpoint

-- Ya nada del catálogo público lee los usuarios: se retira el acceso de `app_public` a `users`
-- (el teléfono de los administradores dejó de ser el contacto de respaldo).
DROP POLICY IF EXISTS users_public_select ON public.users;
--> statement-breakpoint
REVOKE SELECT (tenant_id, phone, role, is_active, created_at) ON public.users FROM app_public;
