-- la configuración actual de cada inmobiliaria pasa a ser la VERSIÓN 1 PUBLICADA del
-- asistente (y su borrador), para que publicar/volver atrás tenga punto de partida.
--
-- Se guarda el documento de siembra `schema_version: 0` con los valores TAL CUAL estaban:
-- `tenants.bot_prompt`, `settings.bot_greeting` y la automatización `reminders` (activa y su
-- config). La conversión a los nodos (instrucciones → Reglas, saludo → Bienvenida, avisos →
-- Recordatorios, con los topes y avisos de corte) vive en UN solo lugar:
-- `upgradeAssistantConfig` de packages/contracts/src/assistant/migrate.ts. La API escribe el
-- mismo documento para las inmobiliarias que nazcan después (primera visita al módulo).
-- `settings.working_hours` NO se copia: es un dato de la empresa que no se versiona.
--
-- Idempotente: solo inmobiliarias sin configuración del asistente. Como 0252, las migraciones
-- corren como el dueño y estas tablas tienen RLS FORZADA sin políticas de escritura para él: se
-- quita FORCE solo dentro de esta transacción (ACCESS EXCLUSIVE hasta el COMMIT) y se restaura.
ALTER TABLE public.tenants NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.tenant_automations NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.assistant_configs NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.assistant_config_versions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
INSERT INTO public.assistant_config_versions (tenant_id, number, schema_version, config, note, source)
SELECT
  t.id,
  1,
  0,
  jsonb_build_object(
    'schema_version', 0,
    'legacy', jsonb_build_object(
      'bot_prompt', t.bot_prompt,
      'bot_greeting', coalesce(t.settings -> 'bot_greeting', 'null'::jsonb),
      'reminders', (
        SELECT jsonb_build_object('enabled', a.enabled, 'config', a.config)
        FROM public.tenant_automations a
        WHERE a.tenant_id = t.id AND a.type = 'reminders'
      )
    )
  ),
  'Configuración inicial (traída de la configuración anterior del asistente)',
  'seed'
FROM public.tenants t
WHERE NOT EXISTS (SELECT 1 FROM public.assistant_configs c WHERE c.tenant_id = t.id)
  AND NOT EXISTS (SELECT 1 FROM public.assistant_config_versions v WHERE v.tenant_id = t.id)
ON CONFLICT (tenant_id, number) DO NOTHING;
--> statement-breakpoint
INSERT INTO public.assistant_configs (tenant_id, published_version_id, draft, draft_revision, draft_base_version_id)
SELECT v.tenant_id, v.id, v.config, 0, v.id
FROM public.assistant_config_versions v
WHERE v.number = 1 AND v.source = 'seed'
  AND NOT EXISTS (SELECT 1 FROM public.assistant_configs c WHERE c.tenant_id = v.tenant_id)
ON CONFLICT (tenant_id) DO NOTHING;
--> statement-breakpoint
ALTER TABLE public.assistant_config_versions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.assistant_configs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.tenant_automations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.tenants FORCE ROW LEVEL SECURITY;
