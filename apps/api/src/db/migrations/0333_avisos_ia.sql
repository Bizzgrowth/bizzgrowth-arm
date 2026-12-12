CREATE TABLE "ai_alert_targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"label" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_alert_targets_kind_check" CHECK (kind IN ('email', 'whatsapp', 'group')),
	CONSTRAINT "ai_alert_targets_value_check" CHECK (length(value) BETWEEN 3 AND 254),
	CONSTRAINT "ai_alert_targets_label_check" CHECK (label IS NULL OR length(label) <= 80)
);
--> statement-breakpoint
CREATE TABLE "ai_failure_incidents" (
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"window_start" timestamp with time zone DEFAULT now() NOT NULL,
	"last_failure_at" timestamp with time zone DEFAULT now() NOT NULL,
	"pending" integer DEFAULT 0 NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"last_alert_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_failure_incidents_tenant_id_kind_pk" PRIMARY KEY("tenant_id","kind"),
	CONSTRAINT "ai_failure_incidents_kind_check" CHECK (kind IN ('rate_limit', 'auth', 'providers_down', 'deadline', 'not_configured', 'unavailable')),
	CONSTRAINT "ai_failure_incidents_counts_check" CHECK (pending >= 0 AND total >= 0)
);
--> statement-breakpoint
CREATE TABLE "platform_ai_alerts" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"window_minutes" smallint DEFAULT 15 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_ai_alerts_singleton_check" CHECK (id = 1),
	CONSTRAINT "platform_ai_alerts_window_check" CHECK (window_minutes BETWEEN 5 AND 240)
);
--> statement-breakpoint
ALTER TABLE "ai_alert_targets" ADD CONSTRAINT "ai_alert_targets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_alert_targets" ADD CONSTRAINT "ai_alert_targets_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_alert_targets" ADD CONSTRAINT "ai_alert_targets_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_failure_incidents" ADD CONSTRAINT "ai_failure_incidents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_ai_alerts" ADD CONSTRAINT "platform_ai_alerts_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_ai_alert_targets_tenant" ON "ai_alert_targets" USING btree ("tenant_id");