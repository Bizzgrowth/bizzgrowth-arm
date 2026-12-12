-- «una cosa es ser un lead y otra cosa es ser un miembro asistido por el copiloto; si te
-- desactivan del copiloto, pasas a volverte un lead».
-- `team_contact_keys()` (0497) ahora devuelve SOLO las claves del equipo ACTIVO: celular y LID
-- de las personas del copiloto AUTORIZADAS (y, si están vinculadas a un usuario, con ese usuario
-- activo), celular de los usuarios activos del panel y números propios de la línea. Las personas
-- desactivadas o excluidas ya no se excluyen de las cifras (sus mensajes siguen el camino de
-- clientes). Mismo cuerpo, mismos permisos y mismo aislamiento por tenant que 0497. No cambia datos.
CREATE OR REPLACE FUNCTION public.team_contact_keys() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(array_agg(DISTINCT k) FILTER (WHERE k IS NOT NULL AND k NOT IN ('', '+')), '{}'::text[])
  FROM (
    SELECT m.phone AS k FROM public.copilot_members m
     WHERE m.tenant_id = public.app_tenant_id() AND m.status = 'authorized'
       AND (m.user_id IS NULL OR EXISTS (
         SELECT 1 FROM public.users mu WHERE mu.id = m.user_id AND mu.tenant_id = m.tenant_id AND mu.is_active))
    UNION ALL
    SELECT m.lid FROM public.copilot_members m
     WHERE m.tenant_id = public.app_tenant_id() AND m.status = 'authorized'
       AND (m.user_id IS NULL OR EXISTS (
         SELECT 1 FROM public.users mu WHERE mu.id = m.user_id AND mu.tenant_id = m.tenant_id AND mu.is_active))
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
COMMENT ON FUNCTION public.team_contact_keys() IS 'Claves de contacto (celular E.164 o LID) del equipo ACTIVO del tenant de la transacción: personas del copiloto autorizadas (con usuario activo si lo tienen), usuarios activos con celular y números propios de la línea. Quien coincide no cuenta como cliente; el desactivado o excluido sí.';
