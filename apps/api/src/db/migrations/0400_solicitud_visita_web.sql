ALTER TABLE "assistant_turn_traces" DROP CONSTRAINT "assistant_turn_traces_trigger_check";--> statement-breakpoint
ALTER TABLE "messages" DROP CONSTRAINT "messages_kind_check";--> statement-breakpoint
ALTER TABLE "notification_logs" DROP CONSTRAINT "notification_logs_related_type_check";--> statement-breakpoint
ALTER TABLE "assistant_turn_traces" ADD CONSTRAINT "assistant_turn_traces_trigger_check" CHECK (trigger IN ('message', 'resume', 'web_form'));--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_kind_check" CHECK (kind IS NULL OR kind IN ('text', 'image', 'sticker', 'audio', 'voice', 'video', 'document', 'location', 'contact', 'unsupported', 'web_form'));--> statement-breakpoint
ALTER TABLE "notification_logs" ADD CONSTRAINT "notification_logs_related_type_check" CHECK (related_type IS NULL OR related_type IN ('appointment', 'escalation', 'reminder', 'availability_inquiry', 'property', 'visit_request'));