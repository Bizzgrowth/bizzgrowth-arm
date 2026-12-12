ALTER TABLE "property_media" ADD COLUMN "variants" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "property_media" ADD COLUMN "hls_key" text;