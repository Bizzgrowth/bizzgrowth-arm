CREATE TABLE "ai_fx_rate" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"usd_cop" numeric(12, 4) NOT NULL,
	"rate_date" date NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_fx_rate_single_check" CHECK (id = 1),
	CONSTRAINT "ai_fx_rate_positive_check" CHECK (usd_cop > 0)
);
--> statement-breakpoint
ALTER TABLE "ai_fx_rate" ADD CONSTRAINT "ai_fx_rate_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
-- tabla de plataforma (sin tenant), como ai_providers: RLS forzada SIN politicas, solo app_admin.
ALTER TABLE public.ai_fx_rate ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ai_fx_rate FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.ai_fx_rate TO app_admin;
--> statement-breakpoint
-- Como toda tabla con updated_at (prueba de esquema): la fecha se mueve sola al actualizar.
CREATE TRIGGER set_updated_at
BEFORE UPDATE ON public.ai_fx_rate
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
