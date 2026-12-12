ALTER TABLE "tenants" ADD COLUMN "logo_source_url" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "logo_crop" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "avatar_source_url" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "avatar_crop" jsonb;--> statement-breakpoint
-- El rol de la app solo puede actualizar columnas explícitas de tenants (ver 0003_security).
GRANT UPDATE (logo_source_url, logo_crop) ON public.tenants TO app_user;
