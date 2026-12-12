-- proveedores de IA de la PLATAFORMA. Seguridad de lo creado en 0330
-- (docs/arquitectura/IA-PROVEEDORES.md).
--
-- ai_providers (claves CIFRADAS por la API con APP_ENCRYPTION_KEY), ai_routing (cadena de
-- respaldo) y ai_model_prices (precios por modelo): tablas de plataforma sin tenant. RLS
-- habilitada y forzada SIN políticas: solo app_admin (BYPASSRLS; consola del superadministrador
-- y turno del asistente) las usa; app_user, app_public y app_report no las ven. Sin DELETE en
-- ai_providers (las 4 filas son fijas) ni en ai_model_prices (un precio se deja en NULL).
-- Las 4 filas fijas de proveedores ANTES de forzar la RLS (el dueño también queda sujeto a FORCE).
INSERT INTO public.ai_providers (provider) VALUES ('deepseek'), ('openai'), ('anthropic'), ('gemini') ON CONFLICT (provider) DO NOTHING;
--> statement-breakpoint
ALTER TABLE public.ai_providers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ai_providers FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ai_routing ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ai_routing FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ai_model_prices ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ai_model_prices FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.ai_providers, public.ai_routing, public.ai_model_prices FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.ai_providers, public.ai_routing, public.ai_model_prices FROM app_user, app_public, app_report;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON public.ai_providers, public.ai_model_prices FROM app_admin;
--> statement-breakpoint
REVOKE TRUNCATE ON public.ai_routing FROM app_admin;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.ai_providers, public.ai_model_prices TO app_admin;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_routing TO app_admin;
--> statement-breakpoint
COMMENT ON TABLE public.ai_providers IS 'Proveedores de IA de la plataforma (DeepSeek, OpenAI, Anthropic, Gemini): clave cifrada (AES-256-GCM), últimos 4 caracteres, estado y última validación. Solo la consola de plataforma.';
--> statement-breakpoint
COMMENT ON TABLE public.ai_routing IS 'Cadena de respaldo de la IA: posición 1 = principal; si falla responde la siguiente. Sin filas = configuración del servidor.';
--> statement-breakpoint
COMMENT ON TABLE public.ai_model_prices IS 'Precio por modelo en USD por 1M de tokens (entrada, entrada en caché, salida) con su fuente y fecha de verificación. NULL = sin precio.';
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.ai_providers FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.ai_routing FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.ai_model_prices FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
-- ai_usage_daily: como ai_usage_monthly (0296). Lee el admin de SU tenant; escribe solo el
-- sistema (app_admin, modules/ai-usage/record.ts, en la transacción del turno); la consola de
-- plataforma lo agrega como app_admin. Sin acceso para app_report ni app_public. Solo cifras.
SELECT public.apply_tenant_rls('public.ai_usage_daily', 'admins', 'none', 'none', 'none');
--> statement-breakpoint
REVOKE ALL ON public.ai_usage_daily FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.ai_usage_daily FROM app_public, app_report;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.ai_usage_daily FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
