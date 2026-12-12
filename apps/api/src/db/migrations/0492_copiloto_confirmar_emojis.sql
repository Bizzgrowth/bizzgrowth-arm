-- «Confirmar con emojis» del copiloto, por inmobiliaria (COPILOTO-REGLAS.md B7). Nuevo kind
-- `copilot_confirm` en message_formats (misma RLS de 0488: leen los roles del tenant, escriben los
-- administradores, nadie borra; sin app_public/app_report).
ALTER TABLE "message_formats" DROP CONSTRAINT "message_formats_kind_check";--> statement-breakpoint
ALTER TABLE "message_formats" ADD CONSTRAINT "message_formats_kind_check" CHECK (kind IN ('assistant_menus', 'copilot_templates', 'copilot_confirm'));
