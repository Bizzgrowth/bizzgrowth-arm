-- Un cliente, un chat: al juntar dos conversaciones de la misma persona
-- (`leads/whatsapp-conversations.ts`), los destacados de TODO el equipo pasan al chat que queda.
-- `message_stars` es personal (RLS por `user_id`): el contexto del sistema no los ve ni los
-- mueve. Esta función, SECURITY DEFINER (dueño), solo cambia `conversation_id` de destacados
-- que YA existen, dentro del tenant de la sesión, y solo si ambos chats son de ese tenant y el
-- mensaje ya está en el chat de destino. No crea, no borra ni expone filas (devuelve un número).
-- Las tablas tienen RLS FORZADA: el dueño necesita sus políticas (patrón de 0221), limitadas a lo
-- que la función hace (leer chats y mensajes para validar; leer y actualizar destacados).
CREATE POLICY message_stars_owner_select ON public.message_stars FOR SELECT TO inmo_owner USING (true);
--> statement-breakpoint
CREATE POLICY message_stars_owner_update ON public.message_stars FOR UPDATE TO inmo_owner USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY messages_owner_select ON public.messages FOR SELECT TO inmo_owner USING (true);
--> statement-breakpoint
CREATE POLICY conversations_owner_select ON public.conversations FOR SELECT TO inmo_owner USING (true);
--> statement-breakpoint
CREATE FUNCTION public.move_message_stars(p_from uuid[], p_to uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_tenant uuid := public.app_tenant_id();
  v_moved integer;
BEGIN
  IF v_tenant IS NULL OR NOT public.app_can_write() THEN
    RAISE EXCEPTION 'move_message_stars: sin tenant o sin permiso de escritura'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.conversations WHERE id = p_to AND tenant_id = v_tenant) THEN
    RAISE EXCEPTION 'move_message_stars: chat de destino ajeno' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.message_stars s SET conversation_id = p_to
  FROM public.messages m
  WHERE s.tenant_id = v_tenant
    AND s.conversation_id = ANY (p_from)
    AND m.id = s.message_id AND m.tenant_id = v_tenant AND m.conversation_id = p_to
    AND EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = s.conversation_id AND c.tenant_id = v_tenant);
  GET DIAGNOSTICS v_moved = ROW_COUNT;
  RETURN v_moved;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.move_message_stars(uuid[], uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.move_message_stars(uuid[], uuid) TO app_user;
