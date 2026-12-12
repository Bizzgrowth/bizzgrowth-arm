-- Límites de tasa compartidos entre réplicas. Estado efímero: UNLOGGED (sin WAL, más
-- rápido; tras una caída de PostgreSQL las cubetas vuelven a estar llenas, lo que equivale a
-- un reinicio del limitador en memoria). Sin tenant: RLS forzada y sin políticas, solo
-- app_admin (BYPASSRLS, DML por ALTER DEFAULT PRIVILEGES de 0003).
ALTER TABLE public.rate_limit_buckets SET UNLOGGED;
--> statement-breakpoint
ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.rate_limit_buckets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.rate_limit_buckets FROM PUBLIC;
--> statement-breakpoint
COMMENT ON TABLE public.rate_limit_buckets IS 'Token bucket compartido del limitador de la API (RATE_LIMIT_STORE=postgres). Efímera; la limpia el propio limitador y el job diario. También respalda el limitador interno de Better Auth.';
--> statement-breakpoint
-- `updated_at` lo fija el propio upsert, pero la regla estructural del proyecto exige el trigger
-- en toda tabla con esa columna (rls.test.ts); el costo por petición es despreciable.
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.rate_limit_buckets FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
