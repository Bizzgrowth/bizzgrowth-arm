-- seguridad de lo creado en 0440 (avisos del servidor, docs/seguridad/ALERTAS-SERVIDOR.md).
--
-- platform_infra_alerts: ajustes de la PLATAFORMA (una fila, id = 1: umbrales, línea de WhatsApp y
-- último reporte de scripts/vigilar.sh). Sin tenant: RLS forzada SIN políticas, solo app_admin
-- (igual que platform_ai_alerts, 0334). La fila se crea antes de forzar la RLS (el dueño también
-- queda sujeto a FORCE).
INSERT INTO public.platform_infra_alerts (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
ALTER TABLE public.platform_infra_alerts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.platform_infra_alerts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.platform_infra_alerts FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.platform_infra_alerts FROM app_user, app_public, app_report;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON public.platform_infra_alerts FROM app_admin;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.platform_infra_alerts TO app_admin;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.platform_infra_alerts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
-- infra_alert_state: avisos del servidor abiertos (una fila por chequeo que falla; se borra al
-- recuperarse). Sin tenant: RLS forzada sin políticas; solo el sistema (app_admin) lee, escribe y
-- borra (reporte de la vigilancia y consola de plataforma).
ALTER TABLE public.infra_alert_state ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.infra_alert_state FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.infra_alert_state FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.infra_alert_state FROM app_user, app_public, app_report;
--> statement-breakpoint
REVOKE TRUNCATE ON public.infra_alert_state FROM app_admin;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.infra_alert_state TO app_admin;
