CREATE TABLE "whatsapp_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"jid" text NOT NULL,
	"name" text,
	"name_fetched_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_groups_channel_jid_key" UNIQUE("channel_id","jid"),
	CONSTRAINT "whatsapp_groups_jid_check" CHECK (jid LIKE '%@g.us' AND char_length(jid) <= 120),
	CONSTRAINT "whatsapp_groups_name_check" CHECK (name IS NULL OR char_length(name) <= 200)
);
--> statement-breakpoint
ALTER TABLE "conversations" ALTER COLUMN "lead_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "group_id" uuid;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "author" jsonb;--> statement-breakpoint
ALTER TABLE "whatsapp_groups" ADD CONSTRAINT "whatsapp_groups_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_groups" ADD CONSTRAINT "whatsapp_groups_channel_id_whatsapp_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."whatsapp_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_whatsapp_groups_tenant" ON "whatsapp_groups" USING btree ("tenant_id");--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_group_id_whatsapp_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."whatsapp_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_group_key" ON "conversations" USING btree ("group_id") WHERE group_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_lead_or_group_check" CHECK ((lead_id IS NULL) <> (group_id IS NULL));
--> statement-breakpoint
-- seguridad de los GRUPOS de la Bandeja (COPILOTO-REGLAS E4/X5). Personalizada.
-- `whatsapp_groups`: la LEEN todos los roles del tenant (la API la muestra solo con
-- `conversations:read`); la escriben el pipeline (contexto de escritura); nadie borra (se va en
-- cascada con la línea o la inmobiliaria). Sin acceso de app_public/app_report.
SELECT public.apply_tenant_rls('public.whatsapp_groups', 'members', 'writers', 'writers', 'none');
--> statement-breakpoint
REVOKE ALL ON public.whatsapp_groups FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.whatsapp_groups FROM app_public, app_report;
--> statement-breakpoint
CREATE TRIGGER set_updated_at
BEFORE UPDATE ON public.whatsapp_groups
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
--> statement-breakpoint
-- La línea del grupo es de la MISMA inmobiliaria (nunca se mezclan grupos de dos inmobiliarias).
CREATE FUNCTION public.whatsapp_groups_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_channels w
    WHERE w.id = NEW.channel_id AND w.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'whatsapp_groups: la línea no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.whatsapp_groups_same_tenant() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER trg_whatsapp_groups_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, channel_id ON public.whatsapp_groups
FOR EACH ROW EXECUTE FUNCTION public.whatsapp_groups_same_tenant();
--> statement-breakpoint
-- El grupo de una conversación es de la MISMA inmobiliaria que la conversación.
CREATE FUNCTION public.conversations_group_same_tenant() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.group_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.whatsapp_groups g
    WHERE g.id = NEW.group_id AND g.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'conversations: el grupo no pertenece al tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.conversations_group_same_tenant() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER trg_conversations_group_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, group_id ON public.conversations
FOR EACH ROW EXECUTE FUNCTION public.conversations_group_same_tenant();