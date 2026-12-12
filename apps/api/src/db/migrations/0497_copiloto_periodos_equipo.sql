-- las personas del EQUIPO que le escriben a la línea no son clientes:
-- «a nosotros nos contó como clientes»). `team_contact_keys()` devuelve las claves de contacto del
-- equipo del tenant de la transacción: celular y LID de las personas del copiloto (todas, también
-- excluidas), celular de los usuarios ACTIVOS del panel y los números propios de la línea (celular
-- y LID de cada canal, número de cada bandeja). La usan el Dashboard (`VERIFIED_LEAD_SQL`) y las
-- consultas del copiloto (clientes, mensajes, estadísticas) para no contarlas.
-- La lista del copiloto solo la lee el administrador (RLS) → SECURITY DEFINER del dueño con
-- políticas de lectura para el dueño (tablas con RLS forzada; mismo patrón de 0211
-- `external_sync_wanted`). Devuelve SOLO claves del tenant de la transacción (sin contexto de
-- tenant = vacío): ningún dato de otra inmobiliaria. No cambia ni borra datos.
DO $$
BEGIN
  EXECUTE format('CREATE POLICY copilot_members_owner_team_select ON public.copilot_members FOR SELECT TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY users_owner_team_select ON public.users FOR SELECT TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY whatsapp_channels_owner_team_select ON public.whatsapp_channels FOR SELECT TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY whatsapp_numbers_owner_team_select ON public.whatsapp_numbers FOR SELECT TO %I USING (true)', current_user);
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.team_contact_keys() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(array_agg(DISTINCT k) FILTER (WHERE k IS NOT NULL AND k NOT IN ('', '+')), '{}'::text[])
  FROM (
    SELECT m.phone AS k FROM public.copilot_members m WHERE m.tenant_id = public.app_tenant_id()
    UNION ALL
    SELECT m.lid FROM public.copilot_members m WHERE m.tenant_id = public.app_tenant_id()
    UNION ALL
    SELECT '+' || regexp_replace(u.phone, '[^0-9]', '', 'g') FROM public.users u
     WHERE u.tenant_id = public.app_tenant_id() AND u.is_active AND u.phone IS NOT NULL
    UNION ALL
    SELECT '+' || regexp_replace(w.phone_number, '[^0-9]', '', 'g') FROM public.whatsapp_channels w
     WHERE w.tenant_id = public.app_tenant_id() AND w.phone_number IS NOT NULL
    UNION ALL
    SELECT w.self_lid FROM public.whatsapp_channels w WHERE w.tenant_id = public.app_tenant_id()
    UNION ALL
    SELECT n.phone_e164 FROM public.whatsapp_numbers n WHERE n.tenant_id = public.app_tenant_id()
  ) x
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.team_contact_keys() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.team_contact_keys() TO app_user, app_admin;
--> statement-breakpoint
COMMENT ON FUNCTION public.team_contact_keys() IS 'Claves de contacto (celular E.164 o LID) del equipo del tenant de la transacción: personas del copiloto, usuarios activos con celular y números propios de la línea. Quien coincide no cuenta como cliente.';
