CREATE TABLE "assistant_voice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_failure_alert_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_voice_tenant_key" UNIQUE("tenant_id")
);
--> statement-breakpoint
CREATE TABLE "lead_voices" (
	"lead_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"voice_id" text NOT NULL,
	"voice_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "integration_settings" DROP CONSTRAINT "integration_settings_kind_check";--> statement-breakpoint
ALTER TABLE "assistant_voice" ADD CONSTRAINT "assistant_voice_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_voices" ADD CONSTRAINT "lead_voices_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_voices" ADD CONSTRAINT "lead_voices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_lead_voices_tenant" ON "lead_voices" USING btree ("tenant_id");--> statement-breakpoint
ALTER TABLE "integration_settings" ADD CONSTRAINT "integration_settings_kind_check" CHECK (kind IN ('wasi', 'notion', 'stripe', 'email', 'twilio', 'meta_app', 'elevenlabs'));