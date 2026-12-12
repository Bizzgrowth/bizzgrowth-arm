CREATE TABLE "assistant_property_searches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"conversation_id" uuid,
	"operation_type" text,
	"property_type" text,
	"city" text,
	"zone" text,
	"bedrooms_min" integer,
	"price_min" numeric(15, 2),
	"price_max" numeric(15, 2),
	"result_total" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_property_searches_operation_check" CHECK (operation_type IS NULL OR operation_type IN ('sale', 'rent')),
	CONSTRAINT "assistant_property_searches_type_check" CHECK (property_type IS NULL OR property_type IN ('house', 'apartment', 'land', 'commercial', 'office', 'warehouse')),
	CONSTRAINT "assistant_property_searches_text_check" CHECK (char_length(coalesce(city, '')) <= 120 AND char_length(coalesce(zone, '')) <= 120),
	CONSTRAINT "assistant_property_searches_total_check" CHECK (result_total >= 0)
);
--> statement-breakpoint
CREATE TABLE "lead_signals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"signal" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lead_signals_signal_check" CHECK (signal IN ('financing', 'visit_request'))
);
--> statement-breakpoint
CREATE TABLE "team_report_sends" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"subject_key" text NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "team_report_sends_kind_check" CHECK (kind IN ('daily', 'hot_lead'))
);
--> statement-breakpoint
CREATE TABLE "team_report_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assistant_property_searches" ADD CONSTRAINT "assistant_property_searches_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_property_searches" ADD CONSTRAINT "assistant_property_searches_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_signals" ADD CONSTRAINT "lead_signals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_signals" ADD CONSTRAINT "lead_signals_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_report_sends" ADD CONSTRAINT "team_report_sends_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_report_settings" ADD CONSTRAINT "team_report_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_report_settings" ADD CONSTRAINT "team_report_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_assistant_property_searches_tenant_created" ON "assistant_property_searches" USING btree ("tenant_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_lead_signals_lead_created" ON "lead_signals" USING btree ("tenant_id","lead_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "team_report_sends_subject_key" ON "team_report_sends" USING btree ("tenant_id","kind","subject_key");