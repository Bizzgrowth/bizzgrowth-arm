DROP INDEX "idx_leads_tenant_contact";--> statement-breakpoint
DROP INDEX "idx_leads_tenant_status_contact";--> statement-breakpoint
DROP INDEX "idx_owners_tenant_name";--> statement-breakpoint
CREATE INDEX "idx_leads_tenant_contact" ON "leads" USING btree ("tenant_id","last_contact_at" DESC NULLS LAST,"id" DESC NULLS FIRST,search_text);--> statement-breakpoint
CREATE INDEX "idx_leads_tenant_status_contact" ON "leads" USING btree ("tenant_id","status","last_contact_at" DESC NULLS LAST,"id" DESC NULLS FIRST,search_text);--> statement-breakpoint
CREATE INDEX "idx_owners_tenant_name" ON "owners" USING btree ("tenant_id",lower("name"),"id",search_text);