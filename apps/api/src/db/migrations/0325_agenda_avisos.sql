CREATE TABLE "advisor_availability" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"day_of_week" smallint NOT NULL,
	"start_time" time NOT NULL,
	"end_time" time NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "advisor_availability_check" CHECK (end_time > start_time),
	CONSTRAINT "advisor_availability_day_of_week_check" CHECK (day_of_week >= 0 AND day_of_week <= 6)
);
--> statement-breakpoint
CREATE TABLE "advisor_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "advisor_blocks_range_check" CHECK (ends_at > starts_at)
);
--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "buffer_minutes" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "slot_enforced" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "rescheduled_count" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "rescheduled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "cancelled_by" text;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "cancelled_late" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "client_confirmation" text DEFAULT 'not_requested' NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "client_confirmation_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "confirmation_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "client_notices_sent" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "outcome_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "advisor_availability" ADD CONSTRAINT "advisor_availability_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advisor_availability" ADD CONSTRAINT "advisor_availability_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advisor_blocks" ADD CONSTRAINT "advisor_blocks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advisor_blocks" ADD CONSTRAINT "advisor_blocks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advisor_blocks" ADD CONSTRAINT "advisor_blocks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_advisor_availability_user" ON "advisor_availability" USING btree ("tenant_id","user_id") WHERE is_active = true;--> statement-breakpoint
CREATE INDEX "idx_advisor_blocks_user_ends" ON "advisor_blocks" USING btree ("tenant_id","user_id","ends_at");--> statement-breakpoint
CREATE INDEX "idx_appointments_outcome_pending" ON "appointments" USING btree ("scheduled_at") WHERE status IN ('scheduled', 'confirmed') AND outcome_requested_at IS NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_buffer_check" CHECK (buffer_minutes >= 0 AND buffer_minutes <= 240);--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_cancelled_by_check" CHECK (cancelled_by IS NULL OR cancelled_by IN ('client', 'owner', 'staff', 'system'));--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_client_confirmation_check" CHECK (client_confirmation IN ('not_requested', 'pending', 'confirmed', 'declined'));--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_counters_check" CHECK (rescheduled_count >= 0 AND client_notices_sent >= 0);