CREATE TABLE "ai_usage_monthly" (
	"tenant_id" uuid NOT NULL,
	"period" date NOT NULL,
	"source" text NOT NULL,
	"model" text DEFAULT '' NOT NULL,
	"turns" integer DEFAULT 0 NOT NULL,
	"tokens_in" bigint DEFAULT 0 NOT NULL,
	"tokens_out" bigint DEFAULT 0 NOT NULL,
	"tokens_thought" bigint DEFAULT 0 NOT NULL,
	"tokens_cached" bigint DEFAULT 0 NOT NULL,
	"tool_calls" integer DEFAULT 0 NOT NULL,
	"fallbacks" integer DEFAULT 0 NOT NULL,
	"timeouts" integer DEFAULT 0 NOT NULL,
	"deadline_hits" integer DEFAULT 0 NOT NULL,
	"duration_ms" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_usage_monthly_tenant_id_period_source_model_pk" PRIMARY KEY("tenant_id","period","source","model"),
	CONSTRAINT "ai_usage_monthly_source_check" CHECK (source IN ('whatsapp', 'instagram', 'messenger', 'test', 'summarize', 'embeddings', 'dashboard', 'eval')),
	CONSTRAINT "ai_usage_monthly_period_check" CHECK (extract(day from period) = 1)
);
--> statement-breakpoint
CREATE TABLE "ai_usage_turns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source" text NOT NULL,
	"lead_id" uuid,
	"conversation_id" uuid,
	"config_version_id" uuid,
	"config_version_number" integer,
	"config_mode" text,
	"model" text DEFAULT '' NOT NULL,
	"tokens_in" integer DEFAULT 0 NOT NULL,
	"tokens_out" integer DEFAULT 0 NOT NULL,
	"tokens_thought" integer DEFAULT 0 NOT NULL,
	"tokens_cached" integer DEFAULT 0 NOT NULL,
	"rounds" smallint DEFAULT 0 NOT NULL,
	"tool_calls" smallint DEFAULT 0 NOT NULL,
	"tools" text[] DEFAULT '{}'::text[] NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"deadline_hit" boolean DEFAULT false NOT NULL,
	"outcome" text NOT NULL,
	CONSTRAINT "ai_usage_turns_source_check" CHECK (source IN ('whatsapp', 'instagram', 'messenger', 'test', 'summarize', 'embeddings', 'dashboard', 'eval')),
	CONSTRAINT "ai_usage_turns_outcome_check" CHECK (outcome IN ('ok', 'fallback', 'timeout', 'error')),
	CONSTRAINT "ai_usage_turns_tokens_check" CHECK (tokens_in >= 0 AND tokens_out >= 0 AND tokens_thought >= 0 AND tokens_cached >= 0)
);
--> statement-breakpoint
ALTER TABLE "ai_usage_monthly" ADD CONSTRAINT "ai_usage_monthly_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage_turns" ADD CONSTRAINT "ai_usage_turns_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage_turns" ADD CONSTRAINT "ai_usage_turns_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage_turns" ADD CONSTRAINT "ai_usage_turns_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_ai_usage_turns_tenant" ON "ai_usage_turns" USING btree ("tenant_id","occurred_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_ai_usage_turns_version" ON "ai_usage_turns" USING btree ("tenant_id","config_version_id","occurred_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_ai_usage_turns_occurred" ON "ai_usage_turns" USING btree ("occurred_at");