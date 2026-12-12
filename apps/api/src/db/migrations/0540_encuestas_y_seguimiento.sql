CREATE TABLE "visit_surveys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"appointment_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"property_id" uuid,
	"assigned_to" uuid,
	"status" text DEFAULT 'sent' NOT NULL,
	"skip_reason" text,
	"sent_at" timestamp with time zone,
	"rating" smallint,
	"comment" text,
	"answered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_surveys_appointment_key" UNIQUE("appointment_id"),
	CONSTRAINT "visit_surveys_status_check" CHECK (status IN ('sent', 'answered', 'skipped')),
	CONSTRAINT "visit_surveys_rating_check" CHECK (rating IS NULL OR (rating BETWEEN 1 AND 5)),
	CONSTRAINT "visit_surveys_comment_check" CHECK (comment IS NULL OR char_length(comment) <= 1000)
);
--> statement-breakpoint
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_client_confirmation_check";--> statement-breakpoint
ALTER TABLE "tenant_automations" DROP CONSTRAINT "tenant_automations_type_check";--> statement-breakpoint
ALTER TABLE "visit_surveys" ADD CONSTRAINT "visit_surveys_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_surveys" ADD CONSTRAINT "visit_surveys_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_surveys" ADD CONSTRAINT "visit_surveys_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_surveys" ADD CONSTRAINT "visit_surveys_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_surveys" ADD CONSTRAINT "visit_surveys_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_visit_surveys_lead" ON "visit_surveys" USING btree ("lead_id","sent_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_visit_surveys_tenant_answered" ON "visit_surveys" USING btree ("tenant_id","answered_at") WHERE rating IS NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_client_confirmation_check" CHECK (client_confirmation IN ('not_requested', 'pending', 'confirmed', 'declined', 'reschedule_requested'));--> statement-breakpoint
ALTER TABLE "tenant_automations" ADD CONSTRAINT "tenant_automations_type_check" CHECK (type IN ('reminders', 'retry_queue', 'auto_despause', 'unanswered_escalation', 'expire_approvals', 'followup', 'cold_followup', 'visit_survey'));