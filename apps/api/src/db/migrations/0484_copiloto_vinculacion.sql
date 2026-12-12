-- código de vinculación del copiloto y encendido/apagado inmediato (docs/arquitectura/COPILOTO.md).
--
-- Generada (tabla copilot_pairing_codes; copilot_members.phone_learned; sin el CHECK de identidad:
-- una persona «desconectada» queda sin celular ni LID hasta canjear un código nuevo) + seguridad
-- personalizada al final (como 0481):
-- 1. copilot_pairing_codes: el ADMIN de su tenant crea códigos e invalida los anteriores (RLS);
--    el pipeline los canjea como sistema (app_admin). Solo el HMAC del código, nunca en claro.
-- 2. tenants.copilot_enabled (interruptor general): lo cambia el admin. Las inmobiliarias que ya
--    existían quedan ENCENDIDAS solo si ya tenían personas en el copiloto (no rompe lo desplegado).
-- 3. ai_alert_targets: el tema `copilot` queda solo en GRUPOS; en los celulares se quita (sus otros
--    temas siguen); un celular que SOLO tenía el copiloto se borra (no recibía ningún aviso).
-- 4. copilot_messages.channel_id: línea por la que salió cada respuesta (una cita solo despierta a
--    esa línea; auditoría M4).
-- 5. copilot_actions: el admin puede CANCELAR propuestas (solo status/result/resolved_at) en la
--    misma transacción en que apaga o desconecta a una persona.
CREATE TABLE "copilot_pairing_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "copilot_pairing_codes_status_check" CHECK (status IN ('pending', 'used', 'revoked')),
	CONSTRAINT "copilot_pairing_codes_hash_check" CHECK (code_hash ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "copilot_members" DROP CONSTRAINT "copilot_members_identity_check";--> statement-breakpoint
ALTER TABLE "copilot_members" ADD COLUMN "phone_learned" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "copilot_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "copilot_messages" ADD COLUMN "channel_id" uuid;--> statement-breakpoint
ALTER TABLE "copilot_pairing_codes" ADD CONSTRAINT "copilot_pairing_codes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_pairing_codes" ADD CONSTRAINT "copilot_pairing_codes_member_id_copilot_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."copilot_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_pairing_codes" ADD CONSTRAINT "copilot_pairing_codes_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "copilot_pairing_codes_one_pending_key" ON "copilot_pairing_codes" USING btree ("member_id") WHERE status = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "copilot_pairing_codes_pending_hash_key" ON "copilot_pairing_codes" USING btree ("tenant_id","code_hash") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "idx_copilot_pairing_codes_tenant" ON "copilot_pairing_codes" USING btree ("tenant_id","created_at");

--> statement-breakpoint
SELECT public.apply_tenant_rls('public.copilot_pairing_codes', 'admins', 'admins', 'admins', 'none');
--> statement-breakpoint
REVOKE ALL ON public.copilot_pairing_codes FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.copilot_pairing_codes FROM app_public, app_report;
--> statement-breakpoint
REVOKE UPDATE ON public.copilot_pairing_codes FROM app_user;
--> statement-breakpoint
GRANT UPDATE (status) ON public.copilot_pairing_codes TO app_user;
--> statement-breakpoint
CREATE TRIGGER trg_copilot_pairing_codes_same_tenant
BEFORE INSERT OR UPDATE OF tenant_id, member_id ON public.copilot_pairing_codes
FOR EACH ROW EXECUTE FUNCTION public.copilot_same_tenant();
--> statement-breakpoint
SELECT public.apply_tenant_rls('public.copilot_actions', 'admins', 'none', 'admins', 'none');
--> statement-breakpoint
REVOKE UPDATE ON public.copilot_actions FROM app_user;
--> statement-breakpoint
GRANT UPDATE (status, result, resolved_at) ON public.copilot_actions TO app_user;
--> statement-breakpoint
UPDATE public.tenants t SET copilot_enabled = EXISTS (
  SELECT 1 FROM public.copilot_members m WHERE m.tenant_id = t.id
);
--> statement-breakpoint
GRANT UPDATE (copilot_enabled) ON public.tenants TO app_user;
--> statement-breakpoint
DELETE FROM public.ai_alert_targets
WHERE kind <> 'group' AND topics = ARRAY['copilot']::text[];
--> statement-breakpoint
UPDATE public.ai_alert_targets
SET topics = array_remove(topics, 'copilot')
WHERE kind <> 'group' AND 'copilot' = ANY (topics);
