ALTER TABLE "properties" DROP CONSTRAINT "properties_moderation_status_check";--> statement-breakpoint
ALTER TABLE "property_media" DROP CONSTRAINT "property_media_moderation_status_check";--> statement-breakpoint
ALTER TABLE "tenants" DROP CONSTRAINT "tenants_moderation_mode_check";--> statement-breakpoint
ALTER TABLE "tenants" DROP CONSTRAINT "tenants_moderation_reviews_check";--> statement-breakpoint
DROP INDEX "idx_property_media_moderation";--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "alert_status" text;--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "alert_reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "alert_reviewed_by" uuid;--> statement-breakpoint
ALTER TABLE "property_media" ADD COLUMN "alert_status" text;--> statement-breakpoint
ALTER TABLE "property_media" ADD COLUMN "alert_reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "property_media" ADD COLUMN "alert_reviewed_by" uuid;--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_alert_reviewed_by_user_id_fk" FOREIGN KEY ("alert_reviewed_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_media" ADD CONSTRAINT "property_media_alert_reviewed_by_user_id_fk" FOREIGN KEY ("alert_reviewed_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_properties_alert_open" ON "properties" USING btree ("updated_at") WHERE alert_status = 'open';--> statement-breakpoint
CREATE INDEX "idx_property_media_alert_open" ON "property_media" USING btree ("created_at") WHERE alert_status = 'open';--> statement-breakpoint
CREATE INDEX "idx_property_media_moderation" ON "property_media" USING btree ("moderation_status","created_at") WHERE moderation_status = 'rejected';--> statement-breakpoint
ALTER TABLE "tenants" DROP COLUMN "moderation_mode";--> statement-breakpoint
ALTER TABLE "tenants" DROP COLUMN "moderation_reviews_remaining";--> statement-breakpoint
-- Todo se publica al instante; el filtro solo avisa.
-- Datos (idempotente: cada paso solo toca lo que aún tiene el estado anterior), ANTES de los
-- CHECK nuevos. 1) Hallazgos: gravedad `review` → `warning` (alerta) y sin "lo revisará la
-- plataforma" (los mensajes nuevos salen al volver a guardar la propiedad).
UPDATE "properties" p SET "moderation_flags" = (
  SELECT coalesce(jsonb_agg(
    CASE WHEN e.f->>'severity' = 'review' THEN
      jsonb_set(jsonb_set(e.f, '{severity}', '"warning"'), '{message}', to_jsonb(
        replace(e.f->>'message', ': lo revisará la plataforma',
          '. Si es así, cámbialo; si no, ignora este aviso.')))
    ELSE e.f END ORDER BY e.ord), '[]'::jsonb)
  FROM jsonb_array_elements(p."moderation_flags") WITH ORDINALITY AS e(f, ord)
)
WHERE jsonb_typeof(p."moderation_flags") = 'array'
  AND p."moderation_flags" @> '[{"severity":"review"}]'::jsonb;--> statement-breakpoint
-- 2) Retenidas (inmobiliaria nueva, reglas o IA) → publicadas; sus hallazgos → alertas sin revisar.
UPDATE "properties" SET "moderation_status" = 'approved', "moderation_reason" = NULL,
  "alert_status" = CASE WHEN "moderation_flags" @> '[{"severity":"warning"}]'::jsonb THEN 'open' END
WHERE "moderation_status" = 'pending';--> statement-breakpoint
-- 3) Rechazadas por la plataforma (decisión humana) → ocultas a mano, con su motivo.
UPDATE "properties" SET "moderation_status" = 'hidden',
  "alert_status" = CASE WHEN "moderation_flags" @> '[{"severity":"warning"}]'::jsonb THEN 'reviewed' END,
  "alert_reviewed_at" = "moderated_at", "alert_reviewed_by" = "moderated_by"
WHERE "moderation_status" = 'rejected';--> statement-breakpoint
-- 4) Aprobadas por la plataforma con hallazgos: alertas ya revisadas.
UPDATE "properties" SET "alert_status" = 'reviewed', "alert_reviewed_at" = "moderated_at",
  "alert_reviewed_by" = "moderated_by"
WHERE "moderation_status" = 'approved' AND "alert_status" IS NULL
  AND "moderation_flags" @> '[{"severity":"warning"}]'::jsonb;--> statement-breakpoint
-- 5) Fotos/videos "en revisión" (franja dudosa o sin análisis): publicables con alerta. No
-- tienen versiones públicas: quedan `processing` con su original y el servicio `media` los
-- vuelve a procesar sin clasificar al arrancar (`scanReleased`, media-worker/backfill.ts).
UPDATE "property_media" SET "moderation_status" = 'approved', "alert_status" = 'open',
  "status" = 'processing', "progress" = 0, "attempts" = 0, "error" = NULL
WHERE "moderation_status" = 'review' AND "source_key" IS NOT NULL;--> statement-breakpoint
UPDATE "property_media" SET "moderation_status" = 'rejected', "alert_status" = 'open'
WHERE "moderation_status" = 'review';--> statement-breakpoint
-- 6) Ocultas: las del filtro (sin revisor) → alerta sin revisar; las de la plataforma → revisada.
UPDATE "property_media" SET
  "alert_status" = CASE WHEN "moderated_by" IS NULL THEN 'open' ELSE 'reviewed' END,
  "alert_reviewed_at" = CASE WHEN "moderated_by" IS NULL THEN NULL ELSE "moderated_at" END,
  "alert_reviewed_by" = "moderated_by"
WHERE "moderation_status" = 'rejected' AND "alert_status" IS NULL;--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_alert_status_check" CHECK (alert_status IN ('open', 'reviewed'));--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_moderation_status_check" CHECK (moderation_status IN ('approved', 'hidden'));--> statement-breakpoint
ALTER TABLE "property_media" ADD CONSTRAINT "property_media_alert_status_check" CHECK (alert_status IN ('open', 'reviewed'));--> statement-breakpoint
ALTER TABLE "property_media" ADD CONSTRAINT "property_media_moderation_status_check" CHECK (moderation_status IN ('pending', 'approved', 'rejected'));