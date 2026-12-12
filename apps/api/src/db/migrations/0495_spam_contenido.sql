-- spam de contenido del Empleado IA. `spam_at` = el contacto está marcado como spam (no se
-- le responde y no cuenta en las métricas de clientes); `spam_cleared_at` = una persona dijo
-- «No es spam» (el detector ya no lo vuelve a marcar solo). Sin RLS nueva: `leads` ya la tiene y
-- los permisos son por tabla (generada; ajustados nombre y `tag` del journal).
ALTER TABLE "leads" ADD COLUMN "spam_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "spam_cleared_at" timestamp with time zone;
