-- Generada: videos cortos para estados de WhatsApp / reels pedidos al copiloto del equipo
-- (`copilot_videos`: a dónde se responde, lo pedido, el resultado y el tope diario por
-- inmobiliaria). La seguridad va en 0531.
CREATE TABLE "copilot_videos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"member_id" uuid,
	"property_id" uuid,
	"chat" text NOT NULL,
	"reply_to" text NOT NULL,
	"channel_id" uuid,
	"request_id" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"options" jsonb,
	"storage_key" text NOT NULL,
	"size_bytes" integer,
	"duration_ms" integer,
	"error" text,
	"message_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "copilot_videos_status_check" CHECK (status IN ('queued', 'sent', 'failed')),
	CONSTRAINT "copilot_videos_error_check" CHECK (error IS NULL OR length(error) <= 500)
);
--> statement-breakpoint
ALTER TABLE "copilot_videos" ADD CONSTRAINT "copilot_videos_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_videos" ADD CONSTRAINT "copilot_videos_member_id_copilot_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."copilot_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_videos" ADD CONSTRAINT "copilot_videos_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_copilot_videos_day" ON "copilot_videos" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_copilot_videos_queued" ON "copilot_videos" USING btree ("created_at") WHERE status = 'queued';