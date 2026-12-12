ALTER TABLE "whatsapp_channels" ADD COLUMN "down_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD COLUMN "down_alerted_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "idx_document_chunks_fts" ON "document_chunks" USING gin (to_tsvector('spanish'::regconfig, "content"));