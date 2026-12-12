ALTER TABLE "properties" ADD COLUMN "moderation_status" text DEFAULT 'approved' NOT NULL;--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "moderation_reason" text;--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "moderation_flags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "moderated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "moderated_by" uuid;--> statement-breakpoint
ALTER TABLE "property_media" ADD COLUMN "moderation_status" text DEFAULT 'approved' NOT NULL;--> statement-breakpoint
ALTER TABLE "property_media" ADD COLUMN "moderation_score" real;--> statement-breakpoint
ALTER TABLE "property_media" ADD COLUMN "moderation_reason" text;--> statement-breakpoint
ALTER TABLE "property_media" ADD COLUMN "moderated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "property_media" ADD COLUMN "moderated_by" uuid;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "moderation_mode" text DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "moderation_reviews_remaining" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_moderated_by_user_id_fk" FOREIGN KEY ("moderated_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_media" ADD CONSTRAINT "property_media_moderated_by_user_id_fk" FOREIGN KEY ("moderated_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_properties_moderation_pending" ON "properties" USING btree ("moderation_status","updated_at") WHERE moderation_status <> 'approved';--> statement-breakpoint
CREATE INDEX "idx_property_media_moderation" ON "property_media" USING btree ("moderation_status","created_at") WHERE moderation_status in ('review', 'rejected');--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_moderation_status_check" CHECK (moderation_status IN ('approved', 'pending', 'rejected'));--> statement-breakpoint
ALTER TABLE "property_media" ADD CONSTRAINT "property_media_moderation_status_check" CHECK (moderation_status IN ('pending', 'approved', 'review', 'rejected'));--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_moderation_mode_check" CHECK (moderation_mode IN ('auto', 'trusted', 'strict'));--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_moderation_reviews_check" CHECK (moderation_reviews_remaining >= 0);