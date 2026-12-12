CREATE TABLE "contact_avatars" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"status" text DEFAULT 'none' NOT NULL,
	"source_hash" text,
	"source_key" text,
	"thumb_key" text,
	"full_key" text,
	"checked_at" timestamp with time zone,
	"requested_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_avatars_status_check" CHECK (status IN ('none', 'processing', 'ready', 'failed')),
	CONSTRAINT "contact_avatars_hash_check" CHECK (source_hash IS NULL OR source_hash ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "contact_avatars" ADD CONSTRAINT "contact_avatars_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_avatars" ADD CONSTRAINT "contact_avatars_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_contact_avatars_lead" ON "contact_avatars" USING btree ("lead_id");