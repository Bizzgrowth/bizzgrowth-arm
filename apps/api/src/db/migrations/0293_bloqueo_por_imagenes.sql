ALTER TABLE "properties" DROP CONSTRAINT "properties_moderation_status_check";--> statement-breakpoint
ALTER TABLE "property_media" ADD COLUMN "blocks_publication" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_moderation_status_check" CHECK (moderation_status IN ('approved', 'hidden', 'blocked'));