-- Personalizada: precios oficiales de los modelos de imagen (USD por 1M de tokens,
-- aistudio.google.com/docs/pricing,): entrada de texto/imagen y SALIDA DE IMAGEN (30 USD
-- = 0,0336 por imagen 1K de 1.120 tokens). El razonamiento se cobra a precio de texto (7,50 en Nano
-- Banana 2.1) pero se registra junto con la salida: el gasto mostrado es el máximo. Medido con la
-- prueba real : ≈ 0,047–0,049 USD por edición 1K. Patrón de 0332 (FORCE se quita y
-- se restaura dentro de la transacción). Idempotente: no pisa lo que el superadministrador editó.
ALTER TABLE public.ai_model_prices NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
INSERT INTO public.ai_model_prices
  (provider, model, input_per_mtok, cached_input_per_mtok, output_per_mtok, source_url, verified_at, note)
VALUES
  ('gemini', 'gemini-nano-banana-2.1', 1.50, NULL, 30.00, 'https://aistudio.google.com/docs/pricing', '2026-12-06', 'Imágenes del copiloto . Salida = imagen (1K ≈ 0,0336 USD); el razonamiento cuesta 7,50 pero se suma a la salida: el gasto mostrado es el máximo. Medido: ≈ 0,048 USD por edición 1K.'),
  ('gemini', 'gemini-3.1-flash-lite-image', 0.25, NULL, 30.00, 'https://aistudio.google.com/docs/pricing', '2026-12-06', 'Respaldo de imágenes del copiloto . Salida = imagen (1K ≈ 0,0336 USD); el razonamiento cuesta 1,50 pero se suma a la salida.'),
  ('gemini', 'gemini-3.1-flash-image', 0.50, NULL, 60.00, 'https://aistudio.google.com/docs/pricing', '2026-12-06', 'Nano Banana 2 (no es el de por defecto: 1K ≈ 0,067 USD).'),
  ('gemini', 'gemini-3-pro-image', 2.00, NULL, 120.00, 'https://aistudio.google.com/docs/pricing', '2026-12-06', 'Nano Banana Pro: 4 veces más caro (1K ≈ 0,134 USD); no se usa por defecto.')
ON CONFLICT (provider, model) DO NOTHING;
--> statement-breakpoint
ALTER TABLE public.ai_model_prices FORCE ROW LEVEL SECURITY;
