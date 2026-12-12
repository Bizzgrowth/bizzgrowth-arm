-- (CANALES-Y-BANDEJA.md §6.2): índices de la bandeja en el orden de la lista (abiertas por
-- último mensaje con `id` de desempate, tomadas por alguien, en pausa). Generada (drizzle-kit).
CREATE INDEX "idx_conversations_inbox_open" ON "conversations" USING btree ("tenant_id","last_message_at" DESC NULLS LAST,"id" DESC NULLS FIRST) WHERE status <> 'closed';--> statement-breakpoint
CREATE INDEX "idx_conversations_inbox_taken" ON "conversations" USING btree ("tenant_id","taken_by","last_message_at" DESC NULLS LAST) WHERE taken_by IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_conversations_inbox_paused" ON "conversations" USING btree ("tenant_id","last_message_at" DESC NULLS LAST) WHERE bot_paused AND status <> 'closed';