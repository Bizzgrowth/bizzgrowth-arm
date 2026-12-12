CREATE TABLE "whatsapp_reception" (
	"channel_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"last_inbound_event_at" timestamp with time zone,
	"since" timestamp with time zone,
	"restarted_at" timestamp with time zone,
	"alerted_at" timestamp with time zone,
	CONSTRAINT "whatsapp_reception_incident_check" CHECK ((since IS NULL) = (restarted_at IS NULL) AND (alerted_at IS NULL OR since IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "whatsapp_reception" ADD CONSTRAINT "whatsapp_reception_channel_id_whatsapp_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."whatsapp_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_reception" ADD CONSTRAINT "whatsapp_reception_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_whatsapp_reception_tenant" ON "whatsapp_reception" USING btree ("tenant_id");