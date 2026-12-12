CREATE TABLE "lead_merges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"primary_lead_id" uuid NOT NULL,
	"merged_lead_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"channel_user_id" text,
	"channel_handle" text,
	"contact_channel_id" uuid,
	"phone" text,
	"merged_name" text,
	"moved" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"merged_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lead_merges_channel_check" CHECK (channel IN ('whatsapp', 'instagram', 'messenger')),
	CONSTRAINT "lead_merges_not_self_check" CHECK (primary_lead_id <> merged_lead_id)
);
--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD COLUMN "token_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD COLUMN "token_refreshed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD COLUMN "token_refresh_error" text;--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD COLUMN "token_alerted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lead_merges" ADD CONSTRAINT "lead_merges_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_merges" ADD CONSTRAINT "lead_merges_primary_lead_id_leads_id_fk" FOREIGN KEY ("primary_lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_merges" ADD CONSTRAINT "lead_merges_contact_channel_id_whatsapp_channels_id_fk" FOREIGN KEY ("contact_channel_id") REFERENCES "public"."whatsapp_channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_merges" ADD CONSTRAINT "lead_merges_merged_by_users_id_fk" FOREIGN KEY ("merged_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_lead_merges_tenant_channel_user" ON "lead_merges" USING btree ("tenant_id","channel","channel_user_id") WHERE channel_user_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_lead_merges_tenant_phone" ON "lead_merges" USING btree ("tenant_id","phone") WHERE channel = 'whatsapp' AND phone IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_lead_merges_primary" ON "lead_merges" USING btree ("primary_lead_id");