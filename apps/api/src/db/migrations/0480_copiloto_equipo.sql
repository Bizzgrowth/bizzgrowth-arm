CREATE TABLE "copilot_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"target_id" uuid,
	"chat" text NOT NULL,
	"member_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"summary_message_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"result" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "copilot_actions_kind_check" CHECK (kind IN ('create_property', 'edit_property', 'add_photos', 'remove_photos', 'set_cover', 'set_owner', 'send_message', 'resume_and_reply', 'pause_bot', 'take_chat', 'release_chat', 'assign_escalation', 'resolve_escalation')),
	CONSTRAINT "copilot_actions_status_check" CHECK (status IN ('pending', 'applied', 'cancelled', 'expired', 'failed', 'superseded'))
);
--> statement-breakpoint
CREATE TABLE "copilot_media" (
	"media_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"member_id" uuid,
	"chat" text NOT NULL,
	"member_name" text,
	"property_title" text NOT NULL,
	"position" smallint NOT NULL,
	"notified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "copilot_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"lid" text,
	"status" text DEFAULT 'authorized' NOT NULL,
	"can_query" boolean DEFAULT true NOT NULL,
	"can_edit" boolean DEFAULT false NOT NULL,
	"user_id" uuid,
	"last_seen_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "copilot_members_status_check" CHECK (status IN ('authorized', 'excluded')),
	CONSTRAINT "copilot_members_identity_check" CHECK (phone IS NOT NULL OR lid IS NOT NULL),
	CONSTRAINT "copilot_members_phone_check" CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{7,14}$'),
	CONSTRAINT "copilot_members_lid_check" CHECK (lid IS NULL OR lid ~ '^[0-9]{5,25}$'),
	CONSTRAINT "copilot_members_name_check" CHECK (length(name) BETWEEN 1 AND 80)
);
--> statement-breakpoint
CREATE TABLE "copilot_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"chat" text NOT NULL,
	"member_id" uuid,
	"direction" text NOT NULL,
	"provider_message_id" text,
	"sender_phone" text,
	"sender_lid" text,
	"sender_name" text,
	"text" text,
	"media" jsonb,
	"status" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "copilot_messages_direction_check" CHECK (direction IN ('in', 'out')),
	CONSTRAINT "copilot_messages_status_check" CHECK (status IN ('handled', 'ignored', 'error', 'sent')),
	CONSTRAINT "copilot_messages_text_check" CHECK (text IS NULL OR length(text) <= 4000)
);
--> statement-breakpoint
ALTER TABLE "ai_alert_targets" DROP CONSTRAINT "ai_alert_targets_topics_check";--> statement-breakpoint
ALTER TABLE "ai_usage_daily" DROP CONSTRAINT "ai_usage_daily_source_check";--> statement-breakpoint
ALTER TABLE "ai_usage_monthly" DROP CONSTRAINT "ai_usage_monthly_source_check";--> statement-breakpoint
ALTER TABLE "ai_usage_turns" DROP CONSTRAINT "ai_usage_turns_source_check";--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD COLUMN "self_lid" text;--> statement-breakpoint
ALTER TABLE "copilot_actions" ADD CONSTRAINT "copilot_actions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_actions" ADD CONSTRAINT "copilot_actions_target_id_ai_alert_targets_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."ai_alert_targets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_actions" ADD CONSTRAINT "copilot_actions_member_id_copilot_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."copilot_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_media" ADD CONSTRAINT "copilot_media_media_id_property_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."property_media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_media" ADD CONSTRAINT "copilot_media_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_media" ADD CONSTRAINT "copilot_media_member_id_copilot_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."copilot_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_members" ADD CONSTRAINT "copilot_members_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_members" ADD CONSTRAINT "copilot_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_members" ADD CONSTRAINT "copilot_members_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_members" ADD CONSTRAINT "copilot_members_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_messages" ADD CONSTRAINT "copilot_messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_messages" ADD CONSTRAINT "copilot_messages_member_id_copilot_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."copilot_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "copilot_actions_one_pending_key" ON "copilot_actions" USING btree ("tenant_id","chat","member_id") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "idx_copilot_actions_summary" ON "copilot_actions" USING btree ("tenant_id","summary_message_id");--> statement-breakpoint
CREATE INDEX "idx_copilot_media_tenant" ON "copilot_media" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_copilot_media_pending" ON "copilot_media" USING btree ("created_at") WHERE notified_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "copilot_members_tenant_phone_key" ON "copilot_members" USING btree ("tenant_id","phone");--> statement-breakpoint
CREATE UNIQUE INDEX "copilot_members_tenant_lid_key" ON "copilot_members" USING btree ("tenant_id","lid");--> statement-breakpoint
CREATE INDEX "idx_copilot_messages_chat" ON "copilot_messages" USING btree ("tenant_id","chat","created_at");--> statement-breakpoint
CREATE INDEX "idx_copilot_messages_provider" ON "copilot_messages" USING btree ("tenant_id","provider_message_id");--> statement-breakpoint
ALTER TABLE "ai_alert_targets" ADD CONSTRAINT "ai_alert_targets_topics_check" CHECK (cardinality(topics) BETWEEN 1 AND 5 AND topics <@ ARRAY['appointments','attention','ai_failures','infra','copilot']::text[]);--> statement-breakpoint
ALTER TABLE "ai_usage_daily" ADD CONSTRAINT "ai_usage_daily_source_check" CHECK (source IN ('whatsapp', 'instagram', 'messenger', 'test', 'summarize', 'embeddings', 'dashboard', 'eval', 'media', 'copilot'));--> statement-breakpoint
ALTER TABLE "ai_usage_monthly" ADD CONSTRAINT "ai_usage_monthly_source_check" CHECK (source IN ('whatsapp', 'instagram', 'messenger', 'test', 'summarize', 'embeddings', 'dashboard', 'eval', 'media', 'copilot'));--> statement-breakpoint
ALTER TABLE "ai_usage_turns" ADD CONSTRAINT "ai_usage_turns_source_check" CHECK (source IN ('whatsapp', 'instagram', 'messenger', 'test', 'summarize', 'embeddings', 'dashboard', 'eval', 'media', 'copilot'));--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD CONSTRAINT "whatsapp_channels_self_lid_check" CHECK (self_lid IS NULL OR self_lid ~ '^[0-9]{5,25}$');