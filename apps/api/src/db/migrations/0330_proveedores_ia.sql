CREATE TABLE "ai_model_prices" (
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"input_per_mtok" numeric(15, 6),
	"cached_input_per_mtok" numeric(15, 6),
	"output_per_mtok" numeric(15, 6),
	"source_url" text,
	"verified_at" date,
	"note" text,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_model_prices_provider_model_pk" PRIMARY KEY("provider","model"),
	CONSTRAINT "ai_model_prices_provider_check" CHECK (provider IN ('deepseek', 'openai', 'anthropic', 'gemini')),
	CONSTRAINT "ai_model_prices_nonnegative_check" CHECK (coalesce(input_per_mtok, 0) >= 0 AND coalesce(cached_input_per_mtok, 0) >= 0 AND coalesce(output_per_mtok, 0) >= 0)
);
--> statement-breakpoint
CREATE TABLE "ai_providers" (
	"provider" text PRIMARY KEY NOT NULL,
	"api_key_encrypted" text,
	"key_last4" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"base_url" text,
	"verified_at" timestamp with time zone,
	"last_error" text,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_providers_provider_check" CHECK (provider IN ('deepseek', 'openai', 'anthropic', 'gemini')),
	CONSTRAINT "ai_providers_key_check" CHECK ((api_key_encrypted IS NULL) = (key_last4 IS NULL) AND (key_last4 IS NULL OR length(key_last4) <= 4)),
	CONSTRAINT "ai_providers_base_url_check" CHECK (base_url IS NULL OR base_url LIKE 'https://%')
);
--> statement-breakpoint
CREATE TABLE "ai_routing" (
	"position" smallint PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_routing_position_check" CHECK (position BETWEEN 1 AND 4),
	CONSTRAINT "ai_routing_model_check" CHECK (length(model) BETWEEN 1 AND 200)
);
--> statement-breakpoint
CREATE TABLE "ai_usage_daily" (
	"tenant_id" uuid NOT NULL,
	"day" date NOT NULL,
	"source" text NOT NULL,
	"provider" text DEFAULT '' NOT NULL,
	"model" text DEFAULT '' NOT NULL,
	"turns" integer DEFAULT 0 NOT NULL,
	"backup_turns" integer DEFAULT 0 NOT NULL,
	"failed_turns" integer DEFAULT 0 NOT NULL,
	"tokens_in" bigint DEFAULT 0 NOT NULL,
	"tokens_out" bigint DEFAULT 0 NOT NULL,
	"tokens_thought" bigint DEFAULT 0 NOT NULL,
	"tokens_cached" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_usage_daily_tenant_id_day_source_provider_model_pk" PRIMARY KEY("tenant_id","day","source","provider","model"),
	CONSTRAINT "ai_usage_daily_source_check" CHECK (source IN ('whatsapp', 'instagram', 'messenger', 'test', 'summarize', 'embeddings', 'dashboard', 'eval')),
	CONSTRAINT "ai_usage_daily_counts_check" CHECK (turns >= 0 AND backup_turns >= 0 AND failed_turns >= 0 AND tokens_in >= 0 AND tokens_out >= 0 AND tokens_thought >= 0 AND tokens_cached >= 0)
);
--> statement-breakpoint
ALTER TABLE "ai_usage_turns" ADD COLUMN "provider" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_usage_turns" ADD COLUMN "attempts" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_model_prices" ADD CONSTRAINT "ai_model_prices_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_providers" ADD CONSTRAINT "ai_providers_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_routing" ADD CONSTRAINT "ai_routing_provider_ai_providers_provider_fk" FOREIGN KEY ("provider") REFERENCES "public"."ai_providers"("provider") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_routing" ADD CONSTRAINT "ai_routing_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage_daily" ADD CONSTRAINT "ai_usage_daily_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_ai_usage_daily_day" ON "ai_usage_daily" USING btree ("day");