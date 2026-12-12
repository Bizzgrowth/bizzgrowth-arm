-- el LEAD nace cuando la persona escribe o responde (esquema en 0347).
--
-- `leads.lead_since` NULL = CONTACTO (el equipo le escribió primero y aún no responde: tiene
-- chat en la Bandeja, pero no es lead). Toda fila que ya existe ES lead: se rellena con su
-- `created_at` (0347 la dejó con la hora de la migración por el DEFAULT now()). Idempotente (un
-- contacto, NULL, nunca se convierte aquí);
-- sin tocar `updated_at` (no es un cambio del cliente). `leads` tiene RLS FORZADA sin políticas
-- para el dueño: se quita FORCE solo dentro de esta migración (patrón de 0252/0338; el migrador
-- aplica todo en una transacción).
ALTER TABLE public.leads NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.leads DISABLE TRIGGER set_updated_at;
--> statement-breakpoint
UPDATE public.leads
SET lead_since = created_at
WHERE lead_since IS NOT NULL AND lead_since <> created_at;
--> statement-breakpoint
ALTER TABLE public.leads ENABLE TRIGGER set_updated_at;
--> statement-breakpoint
ALTER TABLE public.leads FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
COMMENT ON COLUMN public.leads.lead_since IS
  'Desde cuándo es lead. NULL = contacto al que el equipo escribió primero y que aún no responde (no se lista ni cuenta como lead).';
