CREATE TABLE "infra_alert_state" (
	"key" text PRIMARY KEY NOT NULL,
	"level" text NOT NULL,
	"summary" text NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_notified_at" timestamp with time zone,
	"notify_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "infra_alert_state_level_check" CHECK (level IN ('critical', 'warn')),
	CONSTRAINT "infra_alert_state_key_check" CHECK (length(key) BETWEEN 1 AND 80),
	CONSTRAINT "infra_alert_state_count_check" CHECK (notify_count >= 0)
);
--> statement-breakpoint
CREATE TABLE "platform_infra_alerts" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"via_tenant_id" uuid,
	"disk_percent" smallint DEFAULT 85 NOT NULL,
	"memory_percent" smallint DEFAULT 90 NOT NULL,
	"cert_days" smallint DEFAULT 14 NOT NULL,
	"backup_hours" smallint DEFAULT 26 NOT NULL,
	"repeat_minutes" smallint DEFAULT 360 NOT NULL,
	"last_report_at" timestamp with time zone,
	"last_report_host" text,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_infra_alerts_singleton_check" CHECK (id = 1),
	CONSTRAINT "platform_infra_alerts_disk_check" CHECK (disk_percent BETWEEN 50 AND 99),
	CONSTRAINT "platform_infra_alerts_memory_check" CHECK (memory_percent BETWEEN 50 AND 99),
	CONSTRAINT "platform_infra_alerts_cert_check" CHECK (cert_days BETWEEN 1 AND 60),
	CONSTRAINT "platform_infra_alerts_backup_check" CHECK (backup_hours BETWEEN 2 AND 240),
	CONSTRAINT "platform_infra_alerts_repeat_check" CHECK (repeat_minutes BETWEEN 15 AND 1440)
);
--> statement-breakpoint
ALTER TABLE "ai_alert_targets" DROP CONSTRAINT "ai_alert_targets_topics_check";--> statement-breakpoint
ALTER TABLE "platform_infra_alerts" ADD CONSTRAINT "platform_infra_alerts_via_tenant_id_tenants_id_fk" FOREIGN KEY ("via_tenant_id") REFERENCES "public"."tenants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_infra_alerts" ADD CONSTRAINT "platform_infra_alerts_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_alert_targets" ADD CONSTRAINT "ai_alert_targets_topics_check" CHECK (cardinality(topics) BETWEEN 1 AND 4 AND topics <@ ARRAY['appointments','attention','ai_failures','infra']::text[]);