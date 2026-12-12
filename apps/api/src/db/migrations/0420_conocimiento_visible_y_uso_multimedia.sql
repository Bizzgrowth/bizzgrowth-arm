ALTER TABLE "ai_usage_daily" DROP CONSTRAINT "ai_usage_daily_source_check";--> statement-breakpoint
ALTER TABLE "ai_usage_monthly" DROP CONSTRAINT "ai_usage_monthly_source_check";--> statement-breakpoint
ALTER TABLE "ai_usage_turns" DROP CONSTRAINT "ai_usage_turns_source_check";--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "visible_to_bot" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_usage_daily" ADD CONSTRAINT "ai_usage_daily_source_check" CHECK (source IN ('whatsapp', 'instagram', 'messenger', 'test', 'summarize', 'embeddings', 'dashboard', 'eval', 'media'));--> statement-breakpoint
ALTER TABLE "ai_usage_monthly" ADD CONSTRAINT "ai_usage_monthly_source_check" CHECK (source IN ('whatsapp', 'instagram', 'messenger', 'test', 'summarize', 'embeddings', 'dashboard', 'eval', 'media'));--> statement-breakpoint
ALTER TABLE "ai_usage_turns" ADD CONSTRAINT "ai_usage_turns_source_check" CHECK (source IN ('whatsapp', 'instagram', 'messenger', 'test', 'summarize', 'embeddings', 'dashboard', 'eval', 'media'));