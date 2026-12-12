-- Bandeja › Copiloto como un chat y TRAZA DE LA IA (regla E5).
-- Generada: copilot_messages.attachment (nota de voz guardada / foto que el copiloto envió),
-- copilot_media.source_ref (id en WhatsApp de la foto que quedó en un apartamento) y la tabla
-- copilot_turn_traces (pasos de cada turno: intención, consultas, operaciones, reintento, errores,
-- tiempo y consumo; solo metadatos). Personalizada al final: RLS de solo administradores, sin
-- acceso de app_public/app_report, de SOLO AGREGAR para los roles de la aplicación (como 0486) y
-- coherencia de tenant de la persona.
CREATE TABLE "copilot_turn_traces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"chat" text NOT NULL,
	"member_id" uuid,
	"request_id" text,
	"kind" text NOT NULL,
	"trace" jsonb NOT NULL,
	"duration_ms" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "copilot_turn_traces_kind_check" CHECK (kind IN ('turn', 'filtered'))
);
--> statement-breakpoint
ALTER TABLE "copilot_media" ADD COLUMN "source_ref" text;--> statement-breakpoint
ALTER TABLE "copilot_messages" ADD COLUMN "attachment" jsonb;--> statement-breakpoint
ALTER TABLE "copilot_turn_traces" ADD CONSTRAINT "copilot_turn_traces_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_turn_traces" ADD CONSTRAINT "copilot_turn_traces_member_id_copilot_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."copilot_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_copilot_turn_traces_chat" ON "copilot_turn_traces" USING btree ("tenant_id","chat","created_at");--> statement-breakpoint
CREATE INDEX "idx_copilot_turn_traces_request" ON "copilot_turn_traces" USING btree ("tenant_id","request_id");
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.copilot_turn_traces', 'admins', 'none', 'none', 'none');
--> statement-breakpoint
REVOKE ALL ON public.copilot_turn_traces FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.copilot_turn_traces FROM app_public, app_report;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.copilot_turn_traces FROM app_user, app_admin;
--> statement-breakpoint
CREATE TRIGGER trg_copilot_turn_traces_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, member_id ON public.copilot_turn_traces
FOR EACH ROW EXECUTE FUNCTION public.copilot_same_tenant();
