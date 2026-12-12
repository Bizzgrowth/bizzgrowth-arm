CREATE TABLE "external_sync_refs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"external_id" text,
	"external_url" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"last_error" text,
	"content_hash" text,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_sync_refs_entity_check" CHECK (entity IN ('property', 'owner')),
	CONSTRAINT "external_sync_refs_provider_check" CHECK (provider IN ('wasi', 'notion')),
	CONSTRAINT "external_sync_refs_status_check" CHECK (status IN ('pending', 'synced', 'error', 'removed')),
	CONSTRAINT "external_sync_refs_last_error_check" CHECK (last_error IS NULL OR char_length(last_error) <= 500)
);
--> statement-breakpoint
ALTER TABLE "external_sync_refs" ADD CONSTRAINT "external_sync_refs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_external_sync_refs_entity" ON "external_sync_refs" USING btree ("tenant_id","entity","entity_id","provider");--> statement-breakpoint
CREATE INDEX "idx_external_sync_refs_status" ON "external_sync_refs" USING btree ("tenant_id","provider","status");