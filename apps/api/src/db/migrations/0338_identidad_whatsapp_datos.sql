-- identidad de WhatsApp y nombre del cliente (datos existentes; esquema en 0335).
--
-- 1. Número oculto. Hasta ahora un mensaje de Evolution con `remoteJid: "<dígitos>@lid"` y sin
--    número alterno creaba el lead con `phone = '+lid<dígitos>'` (convención de v1): no sirve
--    para llamar y rompe la unión por teléfono con los leads del portal. El LID pasa a
--    `whatsapp_lid` y `phone` queda NULL hasta conocer el número real (también en los alias de
--    `lead_merges`). La huella de las exclusiones no cambia: la API sigue reconociendo la
--    forma `+lid…` (identity.ts, `identityKeys`).
-- 2. Origen del nombre (`name_source`). `leads.name` nacía del nombre del PERFIL (pushName de
--    WhatsApp, nombre o usuario de Instagram/Messenger), que puede ser un apodo o algo ofensivo y
--    el asistente lo usaba para saludar. El nombre NO cambia (el equipo lo sigue viendo igual en
--    la Bandeja, Leads, búsquedas, exportaciones y avisos); solo se marca su origen para que el
--    asistente reciba únicamente el de origen `client` o `agent` (filtro en la petición a la IA),
--    y el del perfil se copia a `profile_name` («Nombre en WhatsApp» en la ficha):
--    - leads de WhatsApp/Instagram/Messenger: `agent` si un asesor editó el nombre en el panel
--      (auditoría `lead.updated` con `name`); si no, `profile`. Un nombre que el cliente le
--      dio al asistente no se distingue del de perfil (esa actualización no se
--      auditaba): queda `profile` y el asistente lo vuelve a preguntar al agendar.
--    - portal (`web`): `client` (lo escribió el cliente en el formulario);
--    - alta manual o referido: `agent`.
-- Idempotente; sin tocar `updated_at` (no es un cambio del cliente). `leads`, `lead_merges` y
-- `audit_log` tienen RLS FORZADA sin políticas para el dueño: se quita FORCE solo dentro de esta
-- migración (patrón de 0252; el migrador aplica todo en una transacción).
ALTER TABLE public.leads NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.lead_merges NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.audit_log NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.leads DISABLE TRIGGER set_updated_at;
--> statement-breakpoint
UPDATE public.leads
SET whatsapp_lid = substring(phone FROM 5), phone = NULL
WHERE phone ~ '^\+lid[0-9]{5,25}$' AND whatsapp_lid IS NULL;
--> statement-breakpoint
UPDATE public.lead_merges
SET whatsapp_lid = substring(phone FROM 5), phone = NULL
WHERE phone ~ '^\+lid[0-9]{5,25}$' AND whatsapp_lid IS NULL;
--> statement-breakpoint
UPDATE public.leads l
SET name_source = 'agent'
WHERE l.name IS NOT NULL AND l.name_source IS NULL
  AND l.source IN ('whatsapp', 'instagram', 'messenger')
  AND EXISTS (
    SELECT 1 FROM public.audit_log a
    WHERE a.tenant_id = l.tenant_id AND a.entity = 'lead' AND a.entity_id = l.id::text
      AND a.action = 'lead.updated' AND a.diff ? 'name'
  );
--> statement-breakpoint
UPDATE public.leads
SET name_source = 'profile', profile_name = coalesce(profile_name, name)
WHERE name IS NOT NULL AND name_source IS NULL
  AND source IN ('whatsapp', 'instagram', 'messenger');
--> statement-breakpoint
UPDATE public.leads
SET name_source = CASE WHEN source = 'web' THEN 'client' ELSE 'agent' END
WHERE name IS NOT NULL AND name_source IS NULL;
--> statement-breakpoint
ALTER TABLE public.leads ENABLE TRIGGER set_updated_at;
--> statement-breakpoint
ALTER TABLE public.audit_log FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.lead_merges FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.leads FORCE ROW LEVEL SECURITY;
