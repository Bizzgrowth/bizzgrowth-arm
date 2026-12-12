CREATE TABLE "data_subject_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid,
	"subject_ref" uuid NOT NULL,
	"kind" text NOT NULL,
	"topic" text NOT NULL,
	"channel" text NOT NULL,
	"origin" text DEFAULT 'panel' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"received_on" date NOT NULL,
	"due_on" date NOT NULL,
	"extended_at" timestamp with time zone,
	"extension_reason" text,
	"notes" text,
	"resolution" text,
	"escalation_id" uuid,
	"created_by" uuid,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "data_subject_requests_kind_check" CHECK (kind IN ('query', 'claim')),
	CONSTRAINT "data_subject_requests_topic_check" CHECK (topic IN ('access', 'update', 'rectification', 'suppression', 'revocation', 'proof', 'other')),
	CONSTRAINT "data_subject_requests_channel_check" CHECK (channel IN ('whatsapp', 'instagram', 'messenger', 'email', 'phone', 'in_person', 'web', 'other')),
	CONSTRAINT "data_subject_requests_origin_check" CHECK (origin IN ('panel', 'chat')),
	CONSTRAINT "data_subject_requests_status_check" CHECK (status IN ('open', 'closed')),
	CONSTRAINT "data_subject_requests_due_check" CHECK (due_on >= received_on),
	CONSTRAINT "data_subject_requests_closed_check" CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "consent_records" DROP CONSTRAINT "consent_records_purpose_check";--> statement-breakpoint
ALTER TABLE "consent_records" DROP CONSTRAINT "consent_records_channel_check";--> statement-breakpoint
ALTER TABLE "excluded_contacts" ALTER COLUMN "phone" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "consent_records" ADD COLUMN "declared_by" uuid;--> statement-breakpoint
ALTER TABLE "consent_records" ADD COLUMN "api_key_id" uuid;--> statement-breakpoint
ALTER TABLE "excluded_contacts" ADD COLUMN "source" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "excluded_contacts" ADD COLUMN "contact_hash" text;--> statement-breakpoint
ALTER TABLE "data_subject_requests" ADD CONSTRAINT "data_subject_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_subject_requests" ADD CONSTRAINT "data_subject_requests_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_subject_requests" ADD CONSTRAINT "data_subject_requests_escalation_id_escalations_id_fk" FOREIGN KEY ("escalation_id") REFERENCES "public"."escalations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_subject_requests" ADD CONSTRAINT "data_subject_requests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_subject_requests" ADD CONSTRAINT "data_subject_requests_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_data_subject_requests_open" ON "data_subject_requests" USING btree ("tenant_id","due_on") WHERE status = 'open';--> statement-breakpoint
CREATE INDEX "idx_data_subject_requests_lead" ON "data_subject_requests" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "idx_data_subject_requests_tenant_created" ON "data_subject_requests" USING btree ("tenant_id","created_at");--> statement-breakpoint
ALTER TABLE "excluded_contacts" ADD CONSTRAINT "excluded_contacts_tenant_id_contact_hash_key" UNIQUE("tenant_id","contact_hash");--> statement-breakpoint
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_purpose_check" CHECK (purpose IN ('portal_interest', 'portal_visit', 'partner_request', 'panel_account', 'messaging_notice', 'manual_entry', 'revocation', 'data_suppression'));--> statement-breakpoint
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_channel_check" CHECK (channel IN ('web', 'whatsapp', 'instagram', 'messenger', 'panel', 'api'));--> statement-breakpoint
ALTER TABLE "excluded_contacts" ADD CONSTRAINT "excluded_contacts_source_check" CHECK (source IN ('manual', 'revocation', 'suppression'));--> statement-breakpoint
ALTER TABLE "excluded_contacts" ADD CONSTRAINT "excluded_contacts_identity_check" CHECK (phone IS NOT NULL OR contact_hash IS NOT NULL);