-- Se retiran las tarjetas «Google AI (Gemini)» y «OpenAI» de Conectores ›
-- Integraciones: el Empleado IA nunca leyó esas claves por inmobiliaria (usa la cadena de
-- proveedores de la Consola, `ai_providers`), así que guardarlas no hacía nada y engañaba.
--
-- Datos: las filas `integration_settings` con `kind IN ('google_ai','openai')` (config y claves
-- cifradas) se BORRAN antes de estrechar el CHECK: ningún proceso las usa, así que no cambia el
-- comportamiento de nadie; la clave global del servidor (GOOGLE_API_KEY / OPENAI_API_KEY de las
-- variables de entorno) no se toca. Si a futuro cada inmobiliaria trae su propia clave de IA se
-- diseña aparte. Idempotente. La tabla tiene RLS FORZADA sin política de borrado para el dueño:
-- se quita FORCE solo dentro de esta migración (patrón de 0252/0338/0348/0410; el migrador aplica
-- todo en una transacción).
ALTER TABLE "integration_settings" DROP CONSTRAINT "integration_settings_kind_check";--> statement-breakpoint
ALTER TABLE public.integration_settings NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DELETE FROM public.integration_settings WHERE kind IN ('google_ai', 'openai');--> statement-breakpoint
ALTER TABLE public.integration_settings FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "integration_settings" ADD CONSTRAINT "integration_settings_kind_check" CHECK (kind IN ('wasi', 'notion', 'stripe', 'email', 'twilio', 'meta_app'));
