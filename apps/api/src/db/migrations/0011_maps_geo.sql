CREATE TABLE "geo_cache" (
	"key" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "location_precision" text DEFAULT 'approximate' NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_geo_cache_expires" ON "geo_cache" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_location_precision_check" CHECK (location_precision IN ('exact', 'approximate'));--> statement-breakpoint
-- Caché de geocodificación (sin tenant): RLS forzada y sin políticas, solo app_admin (BYPASSRLS).
ALTER TABLE public.geo_cache ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.geo_cache FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.geo_cache FROM PUBLIC;
--> statement-breakpoint
-- Catálogo público: la precisión decide si se publica el punto o un área.
GRANT SELECT (location_precision) ON public.properties TO app_public;
--> statement-breakpoint
CREATE OR REPLACE VIEW public.public_catalog_properties WITH (security_invoker = true) AS
SELECT
  p.id, p.tenant_id, t.slug AS tenant_slug, p.property_code, p.title, p.description,
  p.property_type, p.operation_type, p.is_for_sale, p.is_for_rent, p.price, p.rent_price,
  p.admin_fee, p.currency, p.address, p.city, p.state, p.country, p.zone, p.latitude,
  p.longitude, p.bedrooms, p.bathrooms, p.parking_spots, p.total_area, p.built_area,
  p.year_built, p.stratum, p.amenities, p.images, p.videos, p.is_featured,
  p.created_at, p.updated_at, p.location_precision
FROM public.properties p
JOIN public.tenants t ON t.id = p.tenant_id
WHERE p.status = 'active';