-- consumo de la IA. Seguridad de lo creado en 0293 (ASISTENTE-CONFIGURABLE.md §12).
--
-- ai_usage_turns (una fila por turno, 90 días) y ai_usage_monthly (totales por mes, origen y
-- modelo): solo el ADMINISTRADOR del tenant los lee (`assistant:configure`, GET
-- /v1/assistant/usage). Nadie los escribe como app_user: los registra el sistema (`app_admin`,
-- BYPASSRLS, modules/ai-usage/record.ts) en la misma transacción, y los purga el job de
-- mantenimiento. Sin acceso para el chat de reportes (app_report) ni el catálogo (app_public).
-- No guardan contenido de mensajes ni argumentos de herramientas: solo cifras, nombres de
-- herramientas e ids (lead y conversación con ON DELETE SET NULL: suprimir un lead no deja rastro).
SELECT public.apply_tenant_rls('public.ai_usage_turns', 'admins', 'none', 'none', 'none');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.ai_usage_monthly', 'admins', 'none', 'none', 'none');
--> statement-breakpoint
REVOKE ALL ON public.ai_usage_turns, public.ai_usage_monthly FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.ai_usage_turns, public.ai_usage_monthly FROM app_public, app_report;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.ai_usage_monthly
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
