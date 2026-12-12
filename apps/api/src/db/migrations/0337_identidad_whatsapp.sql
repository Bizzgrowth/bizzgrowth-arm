ALTER TABLE "leads" DROP CONSTRAINT "leads_channel_identity_check";--> statement-breakpoint
ALTER TABLE "lead_merges" ADD COLUMN "whatsapp_lid" text;--> statement-breakpoint
ALTER TABLE "lead_merges" ADD COLUMN "whatsapp_bsuid" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "whatsapp_lid" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "whatsapp_bsuid" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "name_source" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "profile_name" text;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_lead_merges_tenant_whatsapp_lid" ON "lead_merges" USING btree ("tenant_id","whatsapp_lid") WHERE whatsapp_lid IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_lead_merges_tenant_whatsapp_bsuid" ON "lead_merges" USING btree ("tenant_id","whatsapp_bsuid") WHERE whatsapp_bsuid IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_leads_tenant_whatsapp_lid" ON "leads" USING btree ("tenant_id","whatsapp_lid") WHERE whatsapp_lid IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_leads_tenant_whatsapp_bsuid" ON "leads" USING btree ("tenant_id","whatsapp_bsuid") WHERE whatsapp_bsuid IS NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_name_source_check" CHECK (name_source IS NULL OR name_source IN ('profile', 'client', 'agent', 'import'));--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_whatsapp_lid_check" CHECK (whatsapp_lid IS NULL OR whatsapp_lid ~ '^[0-9]{5,25}$');--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_channel_identity_check" CHECK ((channel = 'whatsapp' AND (phone IS NOT NULL OR whatsapp_lid IS NOT NULL OR whatsapp_bsuid IS NOT NULL)) OR (channel <> 'whatsapp' AND channel_user_id IS NOT NULL));