-- El relleno de 0165 no hizo nada y se repite aquí.
--
-- 0165 copiaba el teléfono del primer administrador activo (E.164) al WhatsApp de contacto de las
-- inmobiliarias sin contacto público, para no despublicarlas por sorpresa. Pero las migraciones
-- corren como `inmo_owner`, y `tenants` y `users` tienen RLS FORZADA (también para el dueño) sin
-- políticas para él: el UPDATE no veía ninguna fila y afectó 0 (comprobado: como inmo_owner,
-- `select count(*) from public.tenants` = 0; prueba tests/db/contacto-publico-relleno.test.ts).
--
-- Arreglo: quitar FORCE solo dentro de esta migración y restaurarlo al final. El migrador aplica
-- todas las pendientes en UNA transacción y ALTER TABLE toma ACCESS EXCLUSIVE hasta el COMMIT:
-- ninguna otra sesión ve el estado intermedio, y si algo falla todo se revierte (FORCE incluido).
-- Sin políticas nuevas para el dueño (a diferencia de 0221, que las necesitaba para un trigger).
-- Idempotente: solo toca inmobiliarias que siguen sin contacto válido.
ALTER TABLE public.tenants NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.users NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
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
ALTER TABLE public.users FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.tenants FORCE ROW LEVEL SECURITY;
