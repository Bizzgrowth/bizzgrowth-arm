CREATE TABLE "consent_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"subject_type" text NOT NULL,
	"subject_id" uuid,
	"purpose" text NOT NULL,
	"channel" text NOT NULL,
	"consent_version" text NOT NULL,
	"text_sha256" text NOT NULL,
	"document" text NOT NULL,
	"document_version" text NOT NULL,
	"property_id" uuid,
	"ip" "inet",
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consent_records_subject_type_check" CHECK (subject_type IN ('lead', 'user', 'partner_request')),
	CONSTRAINT "consent_records_purpose_check" CHECK (purpose IN ('portal_interest', 'portal_visit', 'partner_request', 'panel_account', 'messaging_notice')),
	CONSTRAINT "consent_records_channel_check" CHECK (channel IN ('web', 'whatsapp', 'instagram', 'messenger')),
	CONSTRAINT "consent_records_document_check" CHECK (document IN ('terms', 'privacy', 'notice', 'transmission')),
	CONSTRAINT "consent_records_sha256_check" CHECK (text_sha256 ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_consent_records_subject" ON "consent_records" USING btree ("tenant_id","subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "idx_consent_records_tenant_created" ON "consent_records" USING btree ("tenant_id","created_at");