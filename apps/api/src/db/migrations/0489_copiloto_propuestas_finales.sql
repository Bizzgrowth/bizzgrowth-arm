-- (auditoría 2, H-REESCRIBIR) — una propuesta del copiloto RESUELTA no se reescribe. 0486 dejó
-- `copilot_actions` sin UPDATE de `payload`/`kind` ni DELETE, pero los permisos por columna
-- (status, result, resolved_at, summary_message_id) permitían volver una «aplicada» a «pendiente»
-- (se podría confirmar y ejecutar otra vez) o cambiar su resultado. Este disparador solo deja:
--   - pendiente → pendiente: cambiar `summary_message_id` (el resumen se envía después de guardarla);
--   - pendiente → cualquier estado final (applied, cancelled, expired, failed);
--   - reclamada en curso (applied + result «en curso», claimProposal) → applied o failed con su
--     resultado final, UNA vez (`resolved_at` y el resumen no cambian);
--   - resuelta: nada de status, result, resolved_at ni summary_message_id (congelados).
-- Las demás columnas siguen gobernadas por los permisos de 0486 (p. ej. `member_id` → null al quitar
-- a una persona, que hace la base como dueña). Personalizada (sin cambios de esquema Drizzle).
CREATE OR REPLACE FUNCTION public.copilot_actions_transitions()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.status = 'pending' THEN
    IF NEW.status = 'pending'
       AND (NEW.result IS DISTINCT FROM OLD.result OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at) THEN
      RAISE EXCEPTION 'copilot_actions: una propuesta pendiente no tiene resultado'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'applied' AND OLD.result = 'en curso' THEN
    IF NEW.status NOT IN ('applied', 'failed')
       OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
       OR NEW.summary_message_id IS DISTINCT FROM OLD.summary_message_id THEN
      RAISE EXCEPTION 'copilot_actions: la propuesta en curso solo puede terminar (applied/failed)'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     OR NEW.result IS DISTINCT FROM OLD.result
     OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
     OR NEW.summary_message_id IS DISTINCT FROM OLD.summary_message_id THEN
    RAISE EXCEPTION 'copilot_actions: una propuesta resuelta no se puede modificar'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.copilot_actions_transitions() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER trg_copilot_actions_transitions
BEFORE UPDATE ON public.copilot_actions
FOR EACH ROW EXECUTE FUNCTION public.copilot_actions_transitions();
