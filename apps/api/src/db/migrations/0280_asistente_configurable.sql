CREATE TABLE "assistant_config_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"schema_version" smallint NOT NULL,
	"config" jsonb NOT NULL,
	"note" text NOT NULL,
	"source" text NOT NULL,
	"restored_from_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_config_versions_tenant_number_key" UNIQUE("tenant_id","number"),
	CONSTRAINT "assistant_config_versions_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "assistant_config_versions_number_check" CHECK (number >= 1),
	CONSTRAINT "assistant_config_versions_schema_version_check" CHECK (schema_version >= 0),
	CONSTRAINT "assistant_config_versions_source_check" CHECK (source IN ('seed', 'publish', 'restore')),
	CONSTRAINT "assistant_config_versions_note_check" CHECK (char_length(btrim(note)) BETWEEN 3 AND 300),
	CONSTRAINT "assistant_config_versions_restore_check" CHECK ((source = 'restore') = (restored_from_id IS NOT NULL)),
	CONSTRAINT "assistant_config_versions_config_check" CHECK (jsonb_typeof(config) = 'object' AND pg_column_size(config) <= 65536)
);
--> statement-breakpoint
CREATE TABLE "assistant_configs" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"published_version_id" uuid,
	"draft" jsonb NOT NULL,
	"draft_revision" integer DEFAULT 0 NOT NULL,
	"draft_base_version_id" uuid,
	"draft_updated_by" uuid,
	"draft_updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_configs_draft_revision_check" CHECK (draft_revision >= 0),
	CONSTRAINT "assistant_configs_draft_check" CHECK (jsonb_typeof(draft) = 'object' AND pg_column_size(draft) <= 65536)
);
--> statement-breakpoint
ALTER TABLE "assistant_config_versions" ADD CONSTRAINT "assistant_config_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_config_versions" ADD CONSTRAINT "assistant_config_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_config_versions" ADD CONSTRAINT "assistant_config_versions_restored_from_fk" FOREIGN KEY ("tenant_id","restored_from_id") REFERENCES "public"."assistant_config_versions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_configs" ADD CONSTRAINT "assistant_configs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_configs" ADD CONSTRAINT "assistant_configs_draft_updated_by_users_id_fk" FOREIGN KEY ("draft_updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_configs" ADD CONSTRAINT "assistant_configs_published_version_fk" FOREIGN KEY ("tenant_id","published_version_id") REFERENCES "public"."assistant_config_versions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_configs" ADD CONSTRAINT "assistant_configs_draft_base_version_fk" FOREIGN KEY ("tenant_id","draft_base_version_id") REFERENCES "public"."assistant_config_versions"("tenant_id","id") ON DELETE no action ON UPDATE no action;