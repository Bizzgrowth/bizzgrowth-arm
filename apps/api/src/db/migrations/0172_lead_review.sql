CREATE TABLE "lead_close_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"suggested_status" text NOT NULL,
	"reason" text,
	"conversation_id" uuid,
	"evidence_message_id" uuid,
	"evidence_text" text,
	"evidence_at" timestamp with time zone,
	"status" text DEFAULT 'pending' NOT NULL,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lead_close_suggestions_status_check" CHECK (suggested_status IN ('won', 'lost')),
	CONSTRAINT "lead_close_suggestions_state_check" CHECK (status IN ('pending', 'confirmed', 'dismissed')),
	CONSTRAINT "lead_close_suggestions_resolved_check" CHECK ((status = 'pending') = (resolved_at IS NULL))
);
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "verified_at" timestamp with time zone DEFAULT now();--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "verified_via" text DEFAULT 'origin';--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "verified_by" uuid;--> statement-breakpoint
ALTER TABLE "lead_close_suggestions" ADD CONSTRAINT "lead_close_suggestions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_close_suggestions" ADD CONSTRAINT "lead_close_suggestions_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_close_suggestions" ADD CONSTRAINT "lead_close_suggestions_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_close_suggestions" ADD CONSTRAINT "lead_close_suggestions_evidence_message_id_messages_id_fk" FOREIGN KEY ("evidence_message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_close_suggestions" ADD CONSTRAINT "lead_close_suggestions_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_lead_close_suggestions_pending" ON "lead_close_suggestions" USING btree ("lead_id") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "idx_lead_close_suggestions_tenant_status" ON "lead_close_suggestions" USING btree ("tenant_id","status");--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_leads_unverified" ON "leads" USING btree ("tenant_id","created_at") WHERE verified_at IS NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_verified_via_check" CHECK (verified_via IS NULL OR verified_via IN ('origin', 'whatsapp_reply', 'appointment', 'advisor'));--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_verified_pair_check" CHECK ((verified_at IS NULL) = (verified_via IS NULL));