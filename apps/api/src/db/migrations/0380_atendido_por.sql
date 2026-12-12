ALTER TABLE "conversations" ADD COLUMN "ai_reply_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "human_reply_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "last_reply_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "last_reply_by" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "last_human_user_id" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "status_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "status_changed_source" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "status_changed_user_id" uuid;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_last_human_user_id_users_id_fk" FOREIGN KEY ("last_human_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_status_changed_user_id_users_id_fk" FOREIGN KEY ("status_changed_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_last_reply_by_check" CHECK (last_reply_by IS NULL OR last_reply_by IN ('ai', 'human'));--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_status_changed_source_check" CHECK (status_changed_source IS NULL OR status_changed_source IN ('staff', 'assistant', 'api', 'portal', 'system'));