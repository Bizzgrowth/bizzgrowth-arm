-- Generada: copilot_messages.memory_text (nota corta que viaja a la IA como memoria del
-- chat; lo que se ENVIÓ queda siempre en `text`). Personalizada al final: vencimiento de las notas
-- de voz del copiloto (90 días, ) sin romper la bitácora de solo agregar (0486).
ALTER TABLE "copilot_messages" ADD COLUMN "memory_text" text;--> statement-breakpoint

-- Los roles de la aplicación siguen SIN UPDATE sobre copilot_messages. Marcar «vencido» el adjunto
-- de una nota de voz lo hace SOLO esta función SECURITY DEFINER del dueño, con filtros FIJOS: solo
-- adjuntos de tipo voz y solo cambia `attachment` (url vacía + expired = true); la transcripción
-- (`text`) y todo lo demás quedan intactos. La RLS está forzada también para el dueño: estas
-- políticas le dejan ver y tocar únicamente esas filas (patrón de 0486).
CREATE POLICY copilot_messages_owner_voice_select ON public.copilot_messages FOR SELECT TO inmo_owner
  USING (attachment ->> 'type' = 'voice');
--> statement-breakpoint
CREATE POLICY copilot_messages_owner_voice_update ON public.copilot_messages FOR UPDATE TO inmo_owner
  USING (attachment ->> 'type' = 'voice')
  WITH CHECK (attachment ->> 'type' = 'voice');
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.copilot_expire_voice(p_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_n integer;
BEGIN
  UPDATE public.copilot_messages
     SET attachment = attachment || jsonb_build_object('url', '', 'expired', true)
   WHERE id = ANY (p_ids)
     AND attachment ->> 'type' = 'voice'
     AND coalesce(attachment ->> 'expired', 'false') <> 'true';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.copilot_expire_voice(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.copilot_expire_voice(uuid[]) TO app_admin;
