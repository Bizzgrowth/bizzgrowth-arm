CREATE TABLE "agenda_special_dates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"date" date NOT NULL,
	"kind" text NOT NULL,
	"start_time" time,
	"end_time" time,
	"note" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agenda_special_dates_tenant_date_key" UNIQUE("tenant_id","date"),
	CONSTRAINT "agenda_special_dates_kind_check" CHECK (kind IN ('closed', 'open')),
	CONSTRAINT "agenda_special_dates_hours_check" CHECK ((kind = 'closed' AND start_time IS NULL AND end_time IS NULL) OR (kind = 'open' AND start_time IS NOT NULL AND end_time > start_time))
);
--> statement-breakpoint
CREATE TABLE "visit_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"slots" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_schedules_tenant_name_key" UNIQUE("tenant_id","name"),
	CONSTRAINT "visit_schedules_slots_is_array" CHECK (jsonb_typeof(slots) = 'array')
);
--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "visit_schedule_id" uuid;--> statement-breakpoint
ALTER TABLE "agenda_special_dates" ADD CONSTRAINT "agenda_special_dates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda_special_dates" ADD CONSTRAINT "agenda_special_dates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_schedules" ADD CONSTRAINT "visit_schedules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_schedules" ADD CONSTRAINT "visit_schedules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_visit_schedule_id_visit_schedules_id_fk" FOREIGN KEY ("visit_schedule_id") REFERENCES "public"."visit_schedules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_properties_visit_schedule" ON "properties" USING btree ("visit_schedule_id") WHERE visit_schedule_id IS NOT NULL;