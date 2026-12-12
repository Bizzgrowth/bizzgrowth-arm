ALTER TABLE "assistant_turn_traces" ADD COLUMN "trigger" text DEFAULT 'message' NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation_context" ADD COLUMN "customer_typing_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "inbound_dedup" ADD COLUMN "sender_key" text;--> statement-breakpoint
ALTER TABLE "inbound_dedup" ADD COLUMN "done_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "idx_inbound_dedup_in_flight" ON "inbound_dedup" USING btree ("sender_key","received_at") WHERE sender_key IS NOT NULL AND done_at IS NULL;--> statement-breakpoint
ALTER TABLE "assistant_turn_traces" ADD CONSTRAINT "assistant_turn_traces_trigger_check" CHECK (trigger IN ('message', 'resume'));