CREATE TABLE "appointment_seen" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"seen_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "last_change_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "last_change_kind" text;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "last_change_source" text;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "last_change_user_id" uuid;--> statement-breakpoint
ALTER TABLE "appointment_seen" ADD CONSTRAINT "appointment_seen_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_seen" ADD CONSTRAINT "appointment_seen_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_last_change_user_id_users_id_fk" FOREIGN KEY ("last_change_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_appointments_tenant_last_change" ON "appointments" USING btree ("tenant_id","last_change_at" DESC NULLS LAST) WHERE last_change_at IS NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_last_change_kind_check" CHECK (last_change_kind IS NULL OR last_change_kind IN ('created', 'rescheduled', 'cancelled'));--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_last_change_source_check" CHECK (last_change_source IS NULL OR last_change_source IN ('staff', 'assistant', 'portal', 'api', 'owner', 'client', 'system'));