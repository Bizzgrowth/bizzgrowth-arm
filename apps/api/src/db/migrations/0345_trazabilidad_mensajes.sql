ALTER TABLE "messages" ADD COLUMN "deleted_via" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "deleted_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "pending_action" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "pending_action_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "message_revisions" ADD COLUMN "via" text;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_deleted_by_user_id_users_id_fk" FOREIGN KEY ("deleted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_deleted_via_check" CHECK (deleted_via IS NULL OR deleted_via IN ('customer', 'phone', 'crm'));--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_pending_action_check" CHECK (pending_action IS NULL OR pending_action IN ('edit', 'delete'));--> statement-breakpoint
ALTER TABLE "message_revisions" ADD CONSTRAINT "message_revisions_via_check" CHECK (via IS NULL OR via IN ('customer', 'phone', 'crm'));