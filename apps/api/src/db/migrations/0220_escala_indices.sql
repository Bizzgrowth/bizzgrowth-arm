DROP INDEX "idx_leads_active";--> statement-breakpoint
DROP INDEX "idx_properties_search";--> statement-breakpoint
DROP INDEX "idx_consent_records_tenant_created";--> statement-breakpoint
DROP INDEX "idx_messages_conversation_created";--> statement-breakpoint
DROP INDEX "idx_monitor_process_logs_tenant";--> statement-breakpoint
DROP INDEX "idx_audit_log_tenant_created";--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "has_public_image" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_appointments_tenant_scheduled" ON "appointments" USING btree ("tenant_id","scheduled_at","id");--> statement-breakpoint
CREATE INDEX "idx_appointments_tenant_created" ON "appointments" USING btree ("tenant_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "idx_escalations_tenant_created" ON "escalations" USING btree ("tenant_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "idx_escalations_lead_id" ON "escalations" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "idx_conversations_paused" ON "conversations" USING btree ("tenant_id","lead_id") WHERE bot_paused AND status <> 'closed';--> statement-breakpoint
CREATE INDEX "idx_leads_tenant_contact" ON "leads" USING btree ("tenant_id","last_contact_at" DESC NULLS LAST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "idx_leads_tenant_status_contact" ON "leads" USING btree ("tenant_id","status","last_contact_at" DESC NULLS LAST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "idx_leads_tenant_created" ON "leads" USING btree ("tenant_id","created_at" DESC NULLS LAST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "idx_monitor_process_logs_logged" ON "monitor_process_logs" USING btree ("logged_at");--> statement-breakpoint
CREATE INDEX "idx_outbox_created" ON "outbox_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_owners_tenant_name" ON "owners" USING btree ("tenant_id",lower("name"),"id");--> statement-breakpoint
CREATE INDEX "idx_properties_tenant_created" ON "properties" USING btree ("tenant_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "idx_properties_public_featured" ON "properties" USING btree ("is_featured" DESC NULLS FIRST,"created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST) WHERE status = 'active' AND moderation_status = 'approved' AND has_public_image AND btrim(title) <> '' AND (price > 0 OR coalesce(rent_price, 0) > 0);--> statement-breakpoint
CREATE INDEX "idx_properties_public_recent" ON "properties" USING btree ("created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST) WHERE status = 'active' AND moderation_status = 'approved' AND has_public_image AND btrim(title) <> '' AND (price > 0 OR coalesce(rent_price, 0) > 0);--> statement-breakpoint
CREATE INDEX "idx_properties_public_tenant_featured" ON "properties" USING btree ("tenant_id","is_featured" DESC NULLS FIRST,"created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST) WHERE status = 'active' AND moderation_status = 'approved' AND has_public_image AND btrim(title) <> '' AND (price > 0 OR coalesce(rent_price, 0) > 0);--> statement-breakpoint
CREATE INDEX "idx_properties_images" ON "properties" USING gin ("images");--> statement-breakpoint
CREATE INDEX "idx_consent_records_tenant_created" ON "consent_records" USING btree ("tenant_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "idx_messages_conversation_created" ON "messages" USING btree ("conversation_id","tenant_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "idx_monitor_process_logs_tenant" ON "monitor_process_logs" USING btree ("tenant_id","logged_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "idx_audit_log_tenant_created" ON "audit_log" USING btree ("tenant_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);