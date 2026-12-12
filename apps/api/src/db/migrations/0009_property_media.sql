CREATE TABLE "property_media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'processing' NOT NULL,
	"url" text NOT NULL,
	"storage_key" text NOT NULL,
	"source_key" text,
	"thumb_key" text,
	"poster_key" text,
	"whatsapp_key" text,
	"upload_id" text,
	"original_name" text,
	"mime_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"output_bytes" bigint,
	"width" integer,
	"height" integer,
	"duration_ms" integer,
	"progress" smallint DEFAULT 0 NOT NULL,
	"error" text,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "property_media_kind_check" CHECK (kind IN ('image', 'video')),
	CONSTRAINT "property_media_status_check" CHECK (status IN ('processing', 'ready', 'failed')),
	CONSTRAINT "property_media_progress_check" CHECK (progress >= 0 AND progress <= 100),
	CONSTRAINT "property_media_size_check" CHECK (size_bytes >= 0)
);
--> statement-breakpoint
ALTER TABLE "property_media" ADD CONSTRAINT "property_media_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_media" ADD CONSTRAINT "property_media_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_property_media_tenant_url" ON "property_media" USING btree ("tenant_id","url");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_property_media_upload" ON "property_media" USING btree ("upload_id");--> statement-breakpoint
CREATE INDEX "idx_property_media_tenant_status" ON "property_media" USING btree ("tenant_id","status","created_at");