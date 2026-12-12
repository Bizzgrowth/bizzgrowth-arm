-- precios iniciales por modelo (USD por 1M de tokens) en
-- las páginas OFICIALES de cada proveedor (tarifa estándar). Lo que no se pudo verificar queda
-- sin fila (la consola muestra «sin precio, edítalo»). Idempotente: no pisa lo que el
-- superadministrador ya editó. Los modelos con tramos o cambios anunciados lo dicen en `note`.
-- Patrón de 0252: FORCE se quita solo dentro de esta migración (una transacción) y se restaura.
ALTER TABLE public.ai_model_prices NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
INSERT INTO public.ai_model_prices
  (provider, model, input_per_mtok, cached_input_per_mtok, output_per_mtok, source_url, verified_at, note)
VALUES
  ('deepseek', 'deepseek-flash', 0.3, 0.006, 1.2, 'https://api-docs.deepseek.com/quick_start/pricing', '2026-11-28', 'Tarifa de hora pico (lun–vie 01:00–04:00 y 06:00–10:00 UTC); el resto del tiempo cuesta la mitad: el gasto mostrado es el máximo.'),
  ('deepseek', 'deepseek-v4-pro', 1.32, 0.044, 3.96, 'https://api-docs.deepseek.com/quick_start/pricing', '2026-11-28', 'Tarifa de hora pico (lun–vie 01:00–04:00 y 06:00–10:00 UTC); el resto del tiempo cuesta la mitad: el gasto mostrado es el máximo.'),
  ('openai', 'gpt-6.2-sol', 2.00, 0.10, 10.00, 'https://developers.openai.com/api/docs/pricing', '2026-11-28', 'Tarifa estándar de contexto corto.'),
  ('openai', 'gpt-6.1-terra', 1.00, 0.05, 5.00, 'https://developers.openai.com/api/docs/pricing', '2026-11-28', 'Tarifa estándar de contexto corto.'),
  ('openai', 'gpt-6-luna', 0.10, 0.01, 0.50, 'https://developers.openai.com/api/docs/pricing', '2026-11-28', NULL),
  ('openai', 'gpt-5.6-terra', 2.00, 0.20, 12.00, 'https://developers.openai.com/api/docs/pricing', '2026-11-28', 'Tarifa estándar de contexto corto.'),
  ('openai', 'gpt-5.6-luna', 0.20, 0.02, 1.20, 'https://developers.openai.com/api/docs/pricing', '2026-11-28', NULL),
  ('openai', 'gpt-5.5', 5.00, 0.50, 30.00, 'https://developers.openai.com/api/docs/pricing', '2026-11-28', 'Prompts de menos de 272K tokens.'),
  ('openai', 'gpt-5.4', 2.50, 0.25, 15.00, 'https://developers.openai.com/api/docs/pricing', '2026-11-28', NULL),
  ('openai', 'gpt-5.4-mini', 0.75, 0.075, 4.50, 'https://developers.openai.com/api/docs/pricing', '2026-11-28', NULL),
  ('openai', 'gpt-5.4-nano', 0.20, 0.02, 1.25, 'https://developers.openai.com/api/docs/pricing', '2026-11-28', NULL),
  ('openai', 'gpt-5-mini', 0.25, 0.025, 2.00, 'https://developers.openai.com/api/docs/pricing', '2026-11-28', NULL),
  ('openai', 'gpt-5-nano', 0.05, 0.005, 0.40, 'https://developers.openai.com/api/docs/pricing', '2026-11-28', NULL),
  ('openai', 'gpt-4.1', 2.00, 0.50, 8.00, 'https://developers.openai.com/api/docs/pricing', '2026-11-28', NULL),
  ('openai', 'gpt-4.1-mini', 0.40, 0.10, 1.60, 'https://developers.openai.com/api/docs/pricing', '2026-11-28', NULL),
  ('openai', 'gpt-4o', 2.50, 1.25, 10.00, 'https://developers.openai.com/api/docs/pricing', '2026-11-28', NULL),
  ('openai', 'gpt-4o-mini', 0.15, 0.075, 0.60, 'https://developers.openai.com/api/docs/pricing', '2026-11-28', NULL),
  ('anthropic', 'claude-fable-5-2', 8, 0.20, 40, 'https://platform.claude.com/docs/en/about-claude/pricing', '2026-11-28', 'Caché = lectura (cache hits); la escritura de caché no se estima.'),
  ('anthropic', 'claude-opus-5-5', 4, 0.20, 20, 'https://platform.claude.com/docs/en/about-claude/pricing', '2026-11-28', 'Caché = lectura (cache hits); la escritura de caché no se estima.'),
  ('anthropic', 'claude-sonnet-5-5', 2, 0.10, 10, 'https://platform.claude.com/docs/en/about-claude/pricing', '2026-11-28', 'Caché = lectura (cache hits); la escritura de caché no se estima.'),
  ('anthropic', 'claude-haiku-5-5', 0.10, 0.01, 0.50, 'https://platform.claude.com/docs/en/about-claude/pricing', '2026-11-28', 'Prompts de hasta 100.000 tokens; por encima: 0,50 / 0,05 / 2,50.'),
  ('gemini', 'gemini-4-carbon', 2.00, 0.10, 10.00, 'https://aistudio.google.com/docs/pricing', '2026-11-28', 'Hasta el 30-11-2026. Desde el 01-12-2026: 4,00 / 0,20 / 20,00 (actualízalo).'),
  ('gemini', 'gemini-4-argon', 2.00, 0.10, 10.00, 'https://aistudio.google.com/docs/pricing', '2026-11-28', 'Hasta el 30-11-2026. Desde el 01-12-2026: 4,00 / 0,20 / 20,00 (actualízalo).'),
  ('gemini', 'gemini-4-neon', 3.00, 0.15, 15.00, 'https://aistudio.google.com/docs/pricing', '2026-11-28', NULL),
  ('gemini', 'gemini-4-hydrogen', 1.50, 0.075, 7.50, 'https://aistudio.google.com/docs/pricing', '2026-11-28', NULL),
  ('gemini', 'gemini-3.8-flash', 0.75, 0.075, 3.75, 'https://aistudio.google.com/docs/pricing', '2026-11-28', 'Hasta el 31-12-2026. Desde el 01-01-2027: 1,50 / 0,15 / 7,50 (actualízalo).'),
  ('gemini', 'gemini-3.6-flash', 0.75, 0.075, 3.75, 'https://aistudio.google.com/docs/pricing', '2026-11-28', 'Hasta el 31-12-2026. Desde el 01-01-2027: 1,50 / 0,15 / 7,50 (actualízalo).'),
  ('gemini', 'gemini-3.5-flash-lite', 0.30, 0.03, 2.50, 'https://aistudio.google.com/docs/pricing', '2026-11-28', NULL),
  ('gemini', 'gemini-3.1-pro-preview', 2.00, 0.20, 12.00, 'https://aistudio.google.com/docs/pricing', '2026-11-28', 'Prompts de hasta 200K tokens; por encima: 4,00 / 0,40 / 18,00.'),
  ('gemini', 'gemini-3.1-flash-lite', 0.25, 0.025, 1.50, 'https://aistudio.google.com/docs/pricing', '2026-11-28', 'Texto, imagen y video; audio: 0,50 / 0,05.'),
  ('gemini', 'gemini-3-flash-preview', 0.50, 0.05, 3.00, 'https://aistudio.google.com/docs/pricing', '2026-11-28', 'Texto, imagen y video; audio: 1,00 / 0,10.')
ON CONFLICT (provider, model) DO NOTHING;
--> statement-breakpoint
ALTER TABLE public.ai_model_prices FORCE ROW LEVEL SECURITY;
