CREATE TABLE "message_formats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_formats_tenant_kind_key" UNIQUE("tenant_id","kind"),
	CONSTRAINT "message_formats_kind_check" CHECK (kind IN ('assistant_menus', 'copilot_templates'))
);
--> statement-breakpoint
ALTER TABLE "message_formats" ADD CONSTRAINT "message_formats_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- seguridad de message_formats (formatos de mensajes editables por inmobiliaria).
-- La LEEN todos los roles del tenant (el pipeline del Empleado IA la lee con su contexto; la API
-- decide qué se muestra); la crean y actualizan solo administradores (`assistant:configure`);
-- nadie borra (restaurar = guardar los valores por defecto). Sin acceso de app_public/app_report.
SELECT public.apply_tenant_rls('public.message_formats', 'members', 'admins', 'admins', 'none');
--> statement-breakpoint
REVOKE ALL ON public.message_formats FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.message_formats FROM app_public, app_report;
--> statement-breakpoint
CREATE TRIGGER set_updated_at
BEFORE UPDATE ON public.message_formats
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();