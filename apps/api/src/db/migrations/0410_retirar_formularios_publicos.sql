-- Se retiran los formularios públicos de contacto («Me interesa», «Solicitar
-- visita» de la ficha y «Déjanos tus datos» de /nosotros). Un robot podía enviarlos con números de
-- terceros y hacer que la línea de WhatsApp escribiera a desconocidos; el contacto desde la web es
-- ahora SOLO iniciado por el cliente (WhatsApp o llamada).
--
-- Los CHECK vuelven a no admitir lo que agregó 0400. Antes de estrecharlos se convierten,
-- de forma explícita, las filas que pudieran tener esos valores:
--  - `messages.kind = 'web_form'` → `text`: su `content` ya es el texto legible de la solicitud
--    (primera persona del cliente); la Bandeja lo muestra como un mensaje normal del cliente.
--  - `assistant_turn_traces.trigger = 'web_form'` → `message` (el turno respondió a ese mensaje;
--    las trazas se borran solas a los pocos días).
--  - `notification_logs.related_type = 'visit_request'` → NULL (y su `related_id`, que apuntaba al
--    mensaje): el aviso enviado sigue en el registro con su destinatario, canal y estado.
--  - eventos `lead.visit_requested` del outbox sin procesar → dead-letter con el motivo (ya no hay
--    manejador; sin esto se reintentarían con «Evento sin manejador»).
-- Se conservan como HISTÓRICO, sin cambios: las autorizaciones `portal_interest` / `portal_visit` /
-- `portal_contact` (prueba legal; Ley 1581 art. 9) y los leads `source = 'web'` con su verificación
--. Idempotente. Las tablas tienen RLS FORZADA sin políticas de escritura para el dueño: se
-- quita FORCE solo dentro de esta migración (patrón de 0252/0338/0348; el migrador aplica todo en
-- una transacción).
ALTER TABLE "assistant_turn_traces" DROP CONSTRAINT "assistant_turn_traces_trigger_check";--> statement-breakpoint
ALTER TABLE "messages" DROP CONSTRAINT "messages_kind_check";--> statement-breakpoint
ALTER TABLE "notification_logs" DROP CONSTRAINT "notification_logs_related_type_check";--> statement-breakpoint
ALTER TABLE public.messages NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.assistant_turn_traces NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.notification_logs NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.outbox_events NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE public.messages SET kind = 'text' WHERE kind = 'web_form';--> statement-breakpoint
UPDATE public.assistant_turn_traces SET trigger = 'message' WHERE trigger = 'web_form';--> statement-breakpoint
UPDATE public.notification_logs SET related_type = NULL, related_id = NULL
 WHERE related_type = 'visit_request';--> statement-breakpoint
UPDATE public.outbox_events
   SET dead_at = now(), last_error = 'formulario de la web retirado (sin manejador)'
 WHERE type = 'lead.visit_requested' AND processed_at IS NULL AND dead_at IS NULL;--> statement-breakpoint
ALTER TABLE public.messages FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.assistant_turn_traces FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.notification_logs FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.outbox_events FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "assistant_turn_traces" ADD CONSTRAINT "assistant_turn_traces_trigger_check" CHECK (trigger IN ('message', 'resume'));--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_kind_check" CHECK (kind IS NULL OR kind IN ('text', 'image', 'sticker', 'audio', 'voice', 'video', 'document', 'location', 'contact', 'unsupported'));--> statement-breakpoint
ALTER TABLE "notification_logs" ADD CONSTRAINT "notification_logs_related_type_check" CHECK (related_type IS NULL OR related_type IN ('appointment', 'escalation', 'reminder', 'availability_inquiry', 'property'));
