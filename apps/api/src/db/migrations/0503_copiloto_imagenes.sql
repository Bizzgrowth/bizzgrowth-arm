-- Generada: imágenes con IA del copiloto. Permisos propios por persona (can_images,
-- can_analyze; apagados por defecto, también para las que ya existían), foto editada con IA
-- (property_media.ai_edited), versiones de imagen de solo agregar (copilot_images) y lo que pasó
-- con cada una (copilot_image_events), «Modelo para imágenes» de la plataforma (ai_image_routing),
-- propuestas save_image / send_photos / restore_photo y el formato copilot_images. La seguridad
-- va en 0498 y los precios de los modelos de imagen en 0499.
CREATE TABLE "ai_image_routing" (
	"position" smallint PRIMARY KEY NOT NULL,
	"model" text NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_image_routing_position_check" CHECK (position BETWEEN 1 AND 3),
	CONSTRAINT "ai_image_routing_model_check" CHECK (length(model) BETWEEN 1 AND 200)
);
--> statement-breakpoint
CREATE TABLE "copilot_image_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"image_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"member_id" uuid,
	"property_id" uuid,
	"media_id" uuid,
	"mode" text,
	"position" smallint,
	"saved_url" text,
	"replaced_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "copilot_image_events_kind_check" CHECK (kind IN ('saved', 'expired', 'restored'))
);
--> statement-breakpoint
CREATE TABLE "copilot_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"member_id" uuid,
	"chat" text NOT NULL,
	"number" integer NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"parent_id" uuid,
	"root_id" uuid,
	"source_kind" text NOT NULL,
	"property_id" uuid,
	"source_position" smallint,
	"source_url" text,
	"source_ref" text,
	"instruction" text NOT NULL,
	"instructions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"category" text NOT NULL,
	"aspect_ratio" text,
	"width" integer,
	"height" integer,
	"storage_key" text,
	"mime_type" text,
	"size_bytes" integer,
	"model" text,
	"tokens_in" integer DEFAULT 0 NOT NULL,
	"tokens_out" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(12, 6),
	"message_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "copilot_images_kind_check" CHECK (kind IN ('edit', 'create', 'copy', 'crop')),
	CONSTRAINT "copilot_images_status_check" CHECK (status IN ('preview', 'blocked', 'failed')),
	CONSTRAINT "copilot_images_source_check" CHECK (source_kind IN ('listing', 'chat', 'preview', 'none')),
	CONSTRAINT "copilot_images_category_check" CHECK (category IN ('cosmetic', 'staging', 'creative', 'format')),
	CONSTRAINT "copilot_images_instruction_check" CHECK (length(instruction) <= 2000)
);
--> statement-breakpoint
ALTER TABLE "copilot_actions" DROP CONSTRAINT "copilot_actions_kind_check";--> statement-breakpoint
ALTER TABLE "message_formats" DROP CONSTRAINT "message_formats_kind_check";--> statement-breakpoint
ALTER TABLE "copilot_members" ADD COLUMN "can_images" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "copilot_members" ADD COLUMN "can_analyze" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "property_media" ADD COLUMN "ai_edited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_image_routing" ADD CONSTRAINT "ai_image_routing_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_image_events" ADD CONSTRAINT "copilot_image_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_image_events" ADD CONSTRAINT "copilot_image_events_image_id_copilot_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."copilot_images"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_image_events" ADD CONSTRAINT "copilot_image_events_member_id_copilot_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."copilot_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_image_events" ADD CONSTRAINT "copilot_image_events_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_image_events" ADD CONSTRAINT "copilot_image_events_media_id_property_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."property_media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_images" ADD CONSTRAINT "copilot_images_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_images" ADD CONSTRAINT "copilot_images_member_id_copilot_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."copilot_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_images" ADD CONSTRAINT "copilot_images_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_copilot_image_events_image" ON "copilot_image_events" USING btree ("tenant_id","image_id");--> statement-breakpoint
CREATE INDEX "idx_copilot_image_events_saved" ON "copilot_image_events" USING btree ("tenant_id","saved_url");--> statement-breakpoint
CREATE INDEX "idx_copilot_image_events_replaced" ON "copilot_image_events" USING btree ("tenant_id","replaced_url");--> statement-breakpoint
CREATE INDEX "idx_copilot_images_thread" ON "copilot_images" USING btree ("tenant_id","chat","member_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_copilot_images_day" ON "copilot_images" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_copilot_images_message" ON "copilot_images" USING btree ("tenant_id","message_id");--> statement-breakpoint
CREATE INDEX "idx_copilot_images_source" ON "copilot_images" USING btree ("tenant_id","property_id","source_url");--> statement-breakpoint
ALTER TABLE "copilot_actions" ADD CONSTRAINT "copilot_actions_kind_check" CHECK (kind IN ('create_property', 'edit_property', 'add_photos', 'remove_photos', 'set_cover', 'set_owner', 'send_message', 'resume_and_reply', 'pause_bot', 'take_chat', 'release_chat', 'assign_escalation', 'resolve_escalation', 'create_appointment', 'reschedule_appointment', 'cancel_appointment', 'confirm_appointment', 'set_lead_status', 'assign_lead', 'add_lead_note', 'edit_owner', 'complete_appointment', 'no_show_appointment', 'resume_bot', 'create_lead', 'set_assistant_photos', 'update_settings', 'update_assistant', 'save_image', 'send_photos', 'restore_photo'));--> statement-breakpoint
ALTER TABLE "message_formats" ADD CONSTRAINT "message_formats_kind_check" CHECK (kind IN ('assistant_menus', 'copilot_templates', 'copilot_confirm', 'copilot_images'));