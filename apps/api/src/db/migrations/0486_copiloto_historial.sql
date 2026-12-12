-- historial del copiloto inmutable (registro de auditoría). Generada (copilot_actions.member_id
-- sin NOT NULL y ON DELETE SET NULL: quitar a una persona no borra sus propuestas) + personalizada
-- al final (permisos de solo agregar, políticas del dueño para la purga y la función de purga).
ALTER TABLE "copilot_actions" DROP CONSTRAINT "copilot_actions_member_id_copilot_members_id_fk";
--> statement-breakpoint
ALTER TABLE "copilot_actions" ALTER COLUMN "member_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "copilot_actions" ADD CONSTRAINT "copilot_actions_member_id_copilot_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."copilot_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint

-- El historial del copiloto es un REGISTRO DE AUDITORÍA. El
-- Empleado IA lo consulta, nadie lo borra ni lo modifica:
--   1. copilot_messages: de solo agregar para los roles de la aplicación (sin UPDATE ni DELETE).
--   2. copilot_actions: solo las transiciones de estado que usa el código (status, result,
--      resolved_at y, para el sistema, summary_message_id); nunca payload ni kind; sin DELETE.
--      Corregir una propuesta ya no la reescribe: se cierra («reemplazada») y se crea otra.
--   3. Quitar a una persona no borra sus propuestas (arriba: member_id en null, no en cascada).
--   4. Purga (Ley 1581): solo los intentos de NO autorizados y los códigos de vinculación usados o
--      vencidos, a los 30 días, con una función SECURITY DEFINER del dueño con filtros FIJOS.

REVOKE UPDATE, DELETE, TRUNCATE ON public.copilot_messages FROM app_user, app_admin;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.copilot_actions FROM app_user, app_admin;
--> statement-breakpoint
GRANT UPDATE (status, result, resolved_at) ON public.copilot_actions TO app_user;
--> statement-breakpoint
GRANT UPDATE (status, result, resolved_at, summary_message_id) ON public.copilot_actions TO app_admin;
--> statement-breakpoint

-- La RLS está FORZADA también para el dueño: estas políticas le dejan ver y borrar SOLO lo que la
-- purga puede borrar (patrón de 0221). La API nunca se conecta como dueño.
CREATE POLICY copilot_messages_owner_purge_select ON public.copilot_messages FOR SELECT TO inmo_owner
  USING (direction = 'in' AND status = 'ignored' AND reason IN ('unknown_sender', 'pairing_failed'));
--> statement-breakpoint
CREATE POLICY copilot_messages_owner_purge_delete ON public.copilot_messages FOR DELETE TO inmo_owner
  USING (direction = 'in' AND status = 'ignored' AND reason IN ('unknown_sender', 'pairing_failed'));
--> statement-breakpoint
CREATE POLICY copilot_pairing_codes_owner_purge_select ON public.copilot_pairing_codes FOR SELECT TO inmo_owner
  USING (true);
--> statement-breakpoint
CREATE POLICY copilot_pairing_codes_owner_purge_delete ON public.copilot_pairing_codes FOR DELETE TO inmo_owner
  USING (true);
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.copilot_purge_retention(p_now timestamptz)
RETURNS TABLE (attempts integer, codes integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  -- Nunca una fecha futura (no adelanta la purga).
  v_limit timestamptz := least(p_now, now()) - interval '30 days';
  v_attempts integer;
  v_codes integer;
BEGIN
  DELETE FROM public.copilot_messages
   WHERE direction = 'in'
     AND status = 'ignored'
     AND reason IN ('unknown_sender', 'pairing_failed')
     AND created_at < v_limit;
  GET DIAGNOSTICS v_attempts = ROW_COUNT;
  DELETE FROM public.copilot_pairing_codes
   WHERE created_at < v_limit
     AND (status <> 'pending' OR expires_at < least(p_now, now()));
  GET DIAGNOSTICS v_codes = ROW_COUNT;
  RETURN QUERY SELECT v_attempts, v_codes;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.copilot_purge_retention(timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.copilot_purge_retention(timestamptz) TO app_admin;
