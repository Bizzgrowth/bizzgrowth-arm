DROP INDEX "idx_leads_tenant_contact";--> statement-breakpoint
DROP INDEX "idx_leads_tenant_status_contact";--> statement-breakpoint
DROP INDEX "idx_leads_tenant_created";--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "lead_since" timestamp with time zone DEFAULT now();--> statement-breakpoint
CREATE INDEX "idx_leads_tenant_contact" ON "leads" USING btree ("tenant_id","last_contact_at" DESC NULLS LAST,"id" DESC NULLS FIRST,search_text) WHERE lead_since IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_leads_tenant_status_contact" ON "leads" USING btree ("tenant_id","status","last_contact_at" DESC NULLS LAST,"id" DESC NULLS FIRST,search_text) WHERE lead_since IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_leads_tenant_created" ON "leads" USING btree ("tenant_id","created_at" DESC NULLS LAST,"id" DESC NULLS FIRST) WHERE lead_since IS NOT NULL;