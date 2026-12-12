-- citas «nuevas» por persona (contador de «Citas» en el menú lateral; tablas y columnas de 0360).
--
-- 1. `appointment_seen`: marca PERSONAL «visto hasta» (como conversation_reads y message_stars):
--    cada usuario solo ve y escribe SU fila (`app.user_id`), con cualquier rol del tenant (ver
--    citas basta: marcarlas vistas no cambia nada ajeno). Nadie la borra (solo la cascada del
--    usuario o del tenant). Sin acceso para reportes (app_report) ni el catálogo (app_public).
-- 2. Trigger `trg_appointments_last_change`: anota el ÚLTIMO cambio que avisa al equipo —creada,
--    reprogramada (cambió `scheduled_at`) o cancelada (pasó a `cancelled`)— con la hora, el usuario
--    de la transacción (`app.user_id`) y la vía:
--      staff     un miembro del equipo desde el panel (hay usuario y no hay `app.actor`);
--      owner     el propietario la rechazó (`cancelled_by = 'owner'`, fuera del panel);
--      assistant el Empleado IA (pasarela del bot y pipeline: `app.actor = 'assistant'`);
--      api       una integración con API key (`app.actor = 'api'`; el usuario es quien creó la clave);
--      portal    formularios públicos (`app.actor = 'portal'`);
--      client    el cliente, fuera del chat (`cancelled_by = 'client'` sin otra vía);
--      system    tareas automáticas y todo lo demás.
--    Cualquier otro UPDATE conserva lo anotado (la API no puede fijarlo a mano). Las citas que ya
--    existían quedan sin anotar (NULL): no cuentan como nuevas al desplegar.
ALTER TABLE public.appointment_seen ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.appointment_seen FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.appointment_seen FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.appointment_seen TO app_user;
--> statement-breakpoint
CREATE POLICY appointment_seen_app_select ON public.appointment_seen FOR SELECT TO app_user
USING (tenant_id = (SELECT public.app_tenant_id()) AND user_id = (SELECT public.app_user_id()));
--> statement-breakpoint
CREATE POLICY appointment_seen_app_insert ON public.appointment_seen FOR INSERT TO app_user
WITH CHECK (tenant_id = (SELECT public.app_tenant_id()) AND user_id = (SELECT public.app_user_id()));
--> statement-breakpoint
CREATE POLICY appointment_seen_app_update ON public.appointment_seen FOR UPDATE TO app_user
USING (tenant_id = (SELECT public.app_tenant_id()) AND user_id = (SELECT public.app_user_id()))
WITH CHECK (tenant_id = (SELECT public.app_tenant_id()) AND user_id = (SELECT public.app_user_id()));
--> statement-breakpoint
REVOKE ALL ON public.appointment_seen FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.appointment_seen FROM app_public, app_report;
--> statement-breakpoint

CREATE FUNCTION public.appointments_last_change() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_kind text;
  v_user uuid := public.app_user_id();
  v_actor text := nullif(current_setting('app.actor', true), '');
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_kind := 'created';
  ELSIF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    v_kind := 'cancelled';
  ELSIF NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at THEN
    v_kind := 'rescheduled';
  END IF;
  IF v_kind IS NULL THEN
    NEW.last_change_at := OLD.last_change_at;
    NEW.last_change_kind := OLD.last_change_kind;
    NEW.last_change_source := OLD.last_change_source;
    NEW.last_change_user_id := OLD.last_change_user_id;
    RETURN NEW;
  END IF;
  NEW.last_change_kind := v_kind;
  -- Hora real (no la del inicio de la transacción) en milisegundos, la precisión con la que la
  -- web devuelve la marca «visto hasta» (ISO de JavaScript).
  NEW.last_change_at := date_trunc('milliseconds', clock_timestamp());
  NEW.last_change_user_id := v_user;
  NEW.last_change_source := CASE
    WHEN v_user IS NOT NULL AND v_actor IS NULL THEN 'staff'
    WHEN v_kind = 'cancelled' AND NEW.cancelled_by = 'owner' THEN 'owner'
    WHEN v_actor IN ('assistant', 'api', 'portal') THEN v_actor
    WHEN v_kind = 'cancelled' AND NEW.cancelled_by = 'client' THEN 'client'
    ELSE 'system'
  END;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointments_last_change() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER trg_appointments_last_change BEFORE INSERT OR UPDATE ON public.appointments
FOR EACH ROW EXECUTE FUNCTION public.appointments_last_change();
