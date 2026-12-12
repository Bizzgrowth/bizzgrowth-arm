-- Solicitudes de inmobiliarias: tabla de PLATAFORMA, sin tenant. RLS forzada y sin
-- políticas: solo app_admin (BYPASSRLS) la usa; app_user, app_public y app_report no la ven.
ALTER TABLE public.partner_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.partner_requests FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.partner_requests FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.partner_requests FROM app_user, app_public, app_report;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.partner_requests TO app_admin;
--> statement-breakpoint
COMMENT ON TABLE public.partner_requests IS 'Solicitudes de inmobiliarias para publicar en el portal (formulario público, sin cuenta). Las revisa la plataforma (estados new/contacted/approved/rejected).';
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.partner_requests FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
