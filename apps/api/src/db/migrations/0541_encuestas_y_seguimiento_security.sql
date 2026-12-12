-- Personalizada: seguridad de `visit_surveys` (encuesta después de la visita; 0540).
--
-- 1. La LEE cualquier rol de la inmobiliaria (RLS por tenant); la API decide qué muestra a cada rol
--    en los reportes (asesor: solo lo de sus citas; solo lectura: solo totales).
-- 2. La escriben quienes escriben en el tenant (el Empleado IA corre con el rol de sistema
--    `agent` → `app_can_write`): INSERT al enviar y UPDATE al registrar la respuesta. Nadie la
--    borra a mano: cae con la cita, el lead o la inmobiliaria.
-- 3. Coherencia: la cita, el lead, el inmueble y el asesor son del MISMO tenant (SECURITY INVOKER).
-- 4. Sin acceso de `app_public` ni `app_report` (tiene comentarios de clientes).
SELECT public.apply_tenant_rls('public.visit_surveys', 'members', 'writers', 'writers', 'none');
--> statement-breakpoint
REVOKE ALL ON public.visit_surveys FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.visit_surveys FROM app_public, app_report;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.visit_surveys
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
CREATE FUNCTION public.visit_surveys_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.appointments a
    WHERE a.id = NEW.appointment_id AND a.tenant_id = NEW.tenant_id AND a.lead_id = NEW.lead_id
  ) THEN
    RAISE EXCEPTION 'visit_surveys: la cita no pertenece al tenant o al lead'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.property_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.properties p WHERE p.id = NEW.property_id AND p.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'visit_surveys: el inmueble no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.assigned_to IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = NEW.assigned_to AND u.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'visit_surveys: el asesor no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_visit_surveys_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, appointment_id, lead_id, property_id, assigned_to
ON public.visit_surveys FOR EACH ROW EXECUTE FUNCTION public.visit_surveys_same_tenant();
