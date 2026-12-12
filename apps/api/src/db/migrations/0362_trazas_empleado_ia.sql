CREATE TABLE "assistant_turn_traces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"trigger_message_id" uuid,
	"reply_message_id" uuid,
	"outcome" text NOT NULL,
	"reason" text,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reasoning" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_turn_traces_outcome_check" CHECK (outcome IN ('replied', 'no_reply')),
	CONSTRAINT "assistant_turn_traces_size_check" CHECK (coalesce(length(reasoning), 0) <= 4000 AND coalesce(length(reason), 0) <= 500)
);
--> statement-breakpoint
ALTER TABLE "assistant_turn_traces" ADD CONSTRAINT "assistant_turn_traces_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_turn_traces" ADD CONSTRAINT "assistant_turn_traces_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_turn_traces" ADD CONSTRAINT "assistant_turn_traces_trigger_message_id_messages_id_fk" FOREIGN KEY ("trigger_message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_turn_traces" ADD CONSTRAINT "assistant_turn_traces_reply_message_id_messages_id_fk" FOREIGN KEY ("reply_message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_assistant_turn_traces_conversation" ON "assistant_turn_traces" USING btree ("conversation_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_assistant_turn_traces_reply" ON "assistant_turn_traces" USING btree ("reply_message_id");--> statement-breakpoint
CREATE INDEX "idx_assistant_turn_traces_trigger" ON "assistant_turn_traces" USING btree ("trigger_message_id");--> statement-breakpoint
CREATE INDEX "idx_assistant_turn_traces_created" ON "assistant_turn_traces" USING btree ("created_at");