-- corrección de datos aprobada por el dueño. Un miembro ACTIVO del copiloto no
-- es un lead: los leads cuyo celular o LID coincide con una persona AUTORIZADA del copiloto del
-- MISMO negocio (y, si está vinculada a un usuario, con ese usuario activo) pasan a CONTACTO
-- (`lead_since` NULL): salen del tablero de Leads y de las cifras, pero conservan su chat
-- (conversaciones y mensajes), sus citas y todo lo demás. No se borra nada. Quien está desactivado
-- o excluido sigue siendo lead; otros negocios no se tocan. Idempotente (un contacto ya lo es).
-- `leads` tiene RLS FORZADA sin políticas para el dueño: se quita FORCE solo dentro de esta
-- migración y se restaura al final (patrón de 0252/0348; el migrador aplica todo en una
-- transacción). Sin tocar `updated_at` (no es un cambio del cliente). `over_plan` vuelve a false:
-- un contacto no cuenta para el plan.
ALTER TABLE public.leads NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.leads DISABLE TRIGGER set_updated_at;
--> statement-breakpoint
UPDATE public.leads l
SET lead_since = NULL, over_plan = false
WHERE l.lead_since IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM public.copilot_members m
    WHERE m.tenant_id = l.tenant_id
      AND m.status = 'authorized'
      AND (m.user_id IS NULL OR EXISTS (
        SELECT 1 FROM public.users mu WHERE mu.id = m.user_id AND mu.tenant_id = m.tenant_id AND mu.is_active))
      AND ((m.phone IS NOT NULL AND m.phone = l.phone)
        OR (m.lid IS NOT NULL AND m.lid = l.whatsapp_lid))
  );
--> statement-breakpoint
ALTER TABLE public.leads ENABLE TRIGGER set_updated_at;
--> statement-breakpoint
ALTER TABLE public.leads FORCE ROW LEVEL SECURITY;
