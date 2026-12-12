-- avisos cuando la IA falla. Seguridad de lo creado en 0333
-- (docs/arquitectura/IA-PROVEEDORES.md §6).
--
-- platform_ai_alerts: ajustes de la PLATAFORMA (una fila, id = 1: minutos entre avisos). Sin
-- tenant: RLS forzada SIN políticas, solo app_admin. La fila se crea antes de forzar la RLS (el
-- dueño también queda sujeto a FORCE).
INSERT INTO public.platform_ai_alerts (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
ALTER TABLE public.platform_ai_alerts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.platform_ai_alerts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.platform_ai_alerts FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.platform_ai_alerts FROM app_user, app_public, app_report;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON public.platform_ai_alerts FROM app_admin;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.platform_ai_alerts TO app_admin;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.platform_ai_alerts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
-- ai_alert_targets: destinos del aviso. Con tenant = de esa inmobiliaria: solo su ADMIN los ve
-- y gestiona (correos y celulares del equipo; `settings:manage`). tenant_id NULL = de la
-- plataforma: ninguna política de app_user los alcanza (solo app_admin, consola de plataforma).
SELECT public.apply_tenant_rls('public.ai_alert_targets', 'admins', 'admins', 'admins', 'admins');
--> statement-breakpoint
REVOKE ALL ON public.ai_alert_targets FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.ai_alert_targets FROM app_public, app_report;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.ai_alert_targets FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
-- ai_failure_incidents: estado de la deduplicación por inmobiliaria y tipo de falla. Lee el admin
-- de SU tenant (como ai_usage_*); escribe y borra solo el sistema (app_admin) en el turno y en el
-- job de avisos. Sin acceso para app_report ni app_public. Sin datos del cliente.
SELECT public.apply_tenant_rls('public.ai_failure_incidents', 'admins', 'none', 'none', 'none');
--> statement-breakpoint
REVOKE ALL ON public.ai_failure_incidents FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.ai_failure_incidents FROM app_public, app_report;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.ai_failure_incidents FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
