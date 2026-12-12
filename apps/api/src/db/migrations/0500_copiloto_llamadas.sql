-- COPILOTO POR LLAMADA DE WHATSAPP (solo el equipo; docs/arquitectura/COPILOTO.md §9).
-- Generada: copilot_voice_settings (ajustes por inmobiliaria, secretos cifrados), copilot_voice_pins
-- (PIN personal como HMAC, intentos y bloqueo) y copilot_voice_calls (cada llamada: persona,
-- estado, PIN verificado, duración, transcripción con el PIN tachado). Personalizada al final: RLS
-- de solo administradores, sin acceso de app_public/app_report, las llamadas sin borrado para los
-- roles de la aplicación (registro de auditoría), updated_at y coherencia de tenant de la persona.
CREATE TABLE "copilot_voice_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"conversation_id" text NOT NULL,
	"member_id" uuid,
	"caller" text,
	"status" text DEFAULT 'pin_pending' NOT NULL,
	"reason" text,
	"pin_attempts" smallint DEFAULT 0 NOT NULL,
	"pin_verified_at" timestamp with time zone,
	"requests" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"duration_secs" integer,
	"transcript" jsonb,
	"summary_sent_at" timestamp with time zone,
	"warned_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "copilot_voice_calls_status_check" CHECK (status IN ('pin_pending', 'active', 'rejected', 'ended')),
	CONSTRAINT "copilot_voice_calls_reason_check" CHECK (reason IS NULL OR reason IN ('unknown_caller', 'excluded', 'not_recognized', 'calls_off', 'copilot_off', 'no_pin', 'pin_failed', 'pin_locked', 'minutes_cap', 'call_too_long'))
);
--> statement-breakpoint
CREATE TABLE "copilot_voice_pins" (
	"member_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"pin_hash" text NOT NULL,
	"failed_attempts" smallint DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "copilot_voice_pins_hash_check" CHECK (pin_hash ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "copilot_voice_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"agent_id" text,
	"phone_number_id" text,
	"display_number" text,
	"monthly_minutes" integer DEFAULT 300 NOT NULL,
	"max_call_minutes" smallint DEFAULT 15 NOT NULL,
	"warn_percent" smallint DEFAULT 80 NOT NULL,
	"reject_qr_calls" boolean DEFAULT true NOT NULL,
	"tool_secret_enc" text,
	"post_call_secret_enc" text,
	"last_test_at" timestamp with time zone,
	"last_test_ok" boolean,
	"last_test_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "copilot_voice_settings_minutes_check" CHECK (monthly_minutes BETWEEN 0 AND 100000),
	CONSTRAINT "copilot_voice_settings_call_check" CHECK (max_call_minutes BETWEEN 1 AND 60),
	CONSTRAINT "copilot_voice_settings_warn_check" CHECK (warn_percent BETWEEN 50 AND 95)
);
--> statement-breakpoint
ALTER TABLE "copilot_voice_calls" ADD CONSTRAINT "copilot_voice_calls_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_voice_calls" ADD CONSTRAINT "copilot_voice_calls_member_id_copilot_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."copilot_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_voice_pins" ADD CONSTRAINT "copilot_voice_pins_member_id_copilot_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."copilot_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_voice_pins" ADD CONSTRAINT "copilot_voice_pins_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_voice_settings" ADD CONSTRAINT "copilot_voice_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "copilot_voice_calls_conversation_key" ON "copilot_voice_calls" USING btree ("tenant_id","conversation_id");--> statement-breakpoint
CREATE INDEX "idx_copilot_voice_calls_month" ON "copilot_voice_calls" USING btree ("tenant_id","started_at");--> statement-breakpoint
CREATE INDEX "idx_copilot_voice_calls_member" ON "copilot_voice_calls" USING btree ("tenant_id","member_id","started_at");--> statement-breakpoint
CREATE INDEX "idx_copilot_voice_pins_tenant" ON "copilot_voice_pins" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "copilot_voice_settings_tenant_key" ON "copilot_voice_settings" USING btree ("tenant_id");
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.copilot_voice_settings', 'admins', 'admins', 'admins', 'none');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.copilot_voice_pins', 'admins', 'admins', 'admins', 'admins');
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.copilot_voice_calls', 'admins', 'none', 'none', 'none');
--> statement-breakpoint
REVOKE ALL ON public.copilot_voice_settings FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.copilot_voice_settings FROM app_public, app_report;
--> statement-breakpoint
REVOKE ALL ON public.copilot_voice_pins FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.copilot_voice_pins FROM app_public, app_report;
--> statement-breakpoint
REVOKE ALL ON public.copilot_voice_calls FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.copilot_voice_calls FROM app_public, app_report;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON public.copilot_voice_calls FROM app_user, app_admin;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.copilot_voice_settings FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.copilot_voice_pins FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.copilot_voice_calls FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
CREATE TRIGGER trg_copilot_voice_pins_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, member_id ON public.copilot_voice_pins
FOR EACH ROW EXECUTE FUNCTION public.copilot_same_tenant();
--> statement-breakpoint
CREATE TRIGGER trg_copilot_voice_calls_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, member_id ON public.copilot_voice_calls
FOR EACH ROW EXECUTE FUNCTION public.copilot_same_tenant();
