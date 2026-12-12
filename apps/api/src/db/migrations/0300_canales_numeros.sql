-- (CANALES-Y-BANDEJA.md §2): números de WhatsApp (bandejas) y sus vías, límite por
-- inmobiliaria, resumen de conversaciones para la bandeja, lecturas por usuario, vía de cada
-- mensaje y opt_out. Generada (drizzle-kit); seguridad en 0301 y relleno en 0302.
CREATE TABLE "conversation_reads" (
	"user_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"last_read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_reads_pkey" PRIMARY KEY("user_id","conversation_id")
);
--> statement-breakpoint
CREATE TABLE "whatsapp_numbers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"phone_e164" text,
	"name" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"active_channel_id" uuid,
	"route_prompt_at" timestamp with time zone,
	"test_mode" boolean DEFAULT false NOT NULL,
	"test_contacts" text[] DEFAULT '{}'::text[] NOT NULL,
	"warmup_until" timestamp with time zone,
	"last_error" text,
	"switched_at" timestamp with time zone,
	"switched_by" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_numbers_phone_check" CHECK (phone_e164 IS NULL OR phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
	CONSTRAINT "whatsapp_numbers_test_contacts_check" CHECK (cardinality(test_contacts) <= 10),
	CONSTRAINT "whatsapp_numbers_archived_default_check" CHECK (archived_at IS NULL OR NOT is_default)
);
--> statement-breakpoint
ALTER TABLE "excluded_contacts" DROP CONSTRAINT "excluded_contacts_source_check";--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "last_message_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "last_message_role" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "last_message_preview" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "last_inbound_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "last_inbound_provider" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "last_inbound_channel_id" uuid;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "taken_by" uuid;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "taken_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "reopen_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "channel_id" uuid;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "whatsapp_numbers_limit" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD COLUMN "number_id" uuid;--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD COLUMN "templates_state" jsonb;--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD COLUMN "quality_rating" text;--> statement-breakpoint
ALTER TABLE "conversation_reads" ADD CONSTRAINT "conversation_reads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_reads" ADD CONSTRAINT "conversation_reads_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_reads" ADD CONSTRAINT "conversation_reads_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_numbers" ADD CONSTRAINT "whatsapp_numbers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_numbers" ADD CONSTRAINT "whatsapp_numbers_active_channel_id_whatsapp_channels_id_fk" FOREIGN KEY ("active_channel_id") REFERENCES "public"."whatsapp_channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_numbers" ADD CONSTRAINT "whatsapp_numbers_switched_by_users_id_fk" FOREIGN KEY ("switched_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_conversation_reads_conversation" ON "conversation_reads" USING btree ("conversation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_numbers_phone_live_key" ON "whatsapp_numbers" USING btree ("phone_e164") WHERE phone_e164 IS NOT NULL AND archived_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_numbers_tenant_phone_key" ON "whatsapp_numbers" USING btree ("tenant_id","phone_e164") WHERE phone_e164 IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_numbers_one_default_per_tenant" ON "whatsapp_numbers" USING btree ("tenant_id") WHERE is_default;--> statement-breakpoint
CREATE INDEX "idx_whatsapp_numbers_tenant" ON "whatsapp_numbers" USING btree ("tenant_id","created_at");--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_last_inbound_channel_id_whatsapp_channels_id_fk" FOREIGN KEY ("last_inbound_channel_id") REFERENCES "public"."whatsapp_channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_taken_by_users_id_fk" FOREIGN KEY ("taken_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_channel_id_whatsapp_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."whatsapp_channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD CONSTRAINT "whatsapp_channels_number_id_whatsapp_numbers_id_fk" FOREIGN KEY ("number_id") REFERENCES "public"."whatsapp_numbers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD CONSTRAINT "whatsapp_channels_number_provider_key" UNIQUE("number_id","provider");--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_last_message_role_check" CHECK (last_message_role IS NULL OR last_message_role IN ('user', 'assistant', 'system'));--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_last_message_preview_check" CHECK (last_message_preview IS NULL OR char_length(last_message_preview) <= 140);--> statement-breakpoint
ALTER TABLE "excluded_contacts" ADD CONSTRAINT "excluded_contacts_source_check" CHECK (source IN ('manual', 'revocation', 'suppression', 'opt_out'));--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_whatsapp_numbers_limit_check" CHECK (whatsapp_numbers_limit BETWEEN 1 AND 50);
-- whatsapp_channels_number_check y whatsapp_channels_whatsapp_default_check se crean al final
-- de 0302 (después del relleno: las vías actuales aún no tienen número).