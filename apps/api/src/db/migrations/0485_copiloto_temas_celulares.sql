-- Corrige la limpieza de datos de 0484. En «Avisos al equipo» el tema
-- «Copiloto del equipo» solo vale en GRUPOS (el chat directo se reconoce por la persona). 0484 hizo
-- el DELETE/UPDATE sin quitar la RLS FORZADA de `ai_alert_targets`: el migrador (dueño, sin
-- inmobiliaria activa) no vio ninguna fila y en producción el celular conservó `copilot`. Se repite
-- con el patrón de 0338/0410/0430: quitar FORCE solo dentro de esta migración (el migrador aplica
-- todo en una transacción) y volver a ponerlo. Idempotente.
ALTER TABLE public.ai_alert_targets NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DELETE FROM public.ai_alert_targets
WHERE kind <> 'group' AND topics = ARRAY['copilot']::text[];--> statement-breakpoint
UPDATE public.ai_alert_targets
SET topics = array_remove(topics, 'copilot')
WHERE kind <> 'group' AND 'copilot' = ANY (topics);--> statement-breakpoint
ALTER TABLE public.ai_alert_targets FORCE ROW LEVEL SECURITY;
