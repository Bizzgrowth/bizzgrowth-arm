ALTER TABLE "leads" DROP CONSTRAINT "leads_source_check";--> statement-breakpoint
ALTER TABLE "notification_logs" DROP CONSTRAINT "notification_logs_channel_check";--> statement-breakpoint
ALTER TABLE "whatsapp_channels" DROP CONSTRAINT "whatsapp_channels_provider_check";--> statement-breakpoint
DROP INDEX "whatsapp_channels_one_default_per_tenant";--> statement-breakpoint
DROP INDEX "idx_leads_tenant_phone";--> statement-breakpoint
ALTER TABLE "leads" ALTER COLUMN "phone" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "channel" text DEFAULT 'whatsapp' NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "channel_user_id" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "channel_handle" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "contact_channel_id" uuid;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "human_via_provider" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD COLUMN "channel_type" text DEFAULT 'whatsapp' NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD COLUMN "account_handle" text;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_contact_channel_id_whatsapp_channels_id_fk" FOREIGN KEY ("contact_channel_id") REFERENCES "public"."whatsapp_channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_leads_tenant_channel_user" ON "leads" USING btree ("tenant_id","channel","channel_user_id") WHERE channel_user_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_leads_phone_any_channel" ON "leads" USING btree ("tenant_id","phone");--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_channels_one_default_per_tenant_type" ON "whatsapp_channels" USING btree ("tenant_id","channel_type") WHERE is_default;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_leads_tenant_phone" ON "leads" USING btree ("tenant_id","phone") WHERE channel = 'whatsapp';--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_channel_check" CHECK (channel IN ('whatsapp', 'instagram', 'messenger'));--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_channel_identity_check" CHECK ((channel = 'whatsapp' AND phone IS NOT NULL) OR (channel <> 'whatsapp' AND channel_user_id IS NOT NULL));--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_source_check" CHECK (source IN ('whatsapp', 'web', 'manual', 'referral', 'instagram', 'messenger'));--> statement-breakpoint
ALTER TABLE "notification_logs" ADD CONSTRAINT "notification_logs_channel_check" CHECK (channel IN ('meta_whatsapp', 'evolution_whatsapp', 'twilio_whatsapp', 'email', 'instagram', 'messenger'));--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD CONSTRAINT "whatsapp_channels_channel_type_check" CHECK (channel_type IN ('whatsapp', 'instagram', 'messenger'));--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD CONSTRAINT "whatsapp_channels_type_provider_check" CHECK ((channel_type = 'whatsapp' AND provider IN ('evolution', 'meta', 'twilio')) OR (channel_type <> 'whatsapp' AND provider = channel_type));--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD CONSTRAINT "whatsapp_channels_provider_check" CHECK (provider IN ('evolution', 'meta', 'twilio', 'instagram', 'messenger'));