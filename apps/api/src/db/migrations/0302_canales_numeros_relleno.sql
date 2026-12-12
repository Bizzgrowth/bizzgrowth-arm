-- relleno de los números (bandejas) a partir de los canales de WhatsApp actuales y del
-- resumen de cada conversación (CANALES-Y-BANDEJA.md §5.6). IDEMPOTENTE: solo toca vías sin
-- número y conversaciones sin resumen. Nada se borra ni cambia de dueño: leads, conversaciones y
-- mensajes siguen igual (la vía de los mensajes históricos queda NULL).
--
--  1. Cada vía de WhatsApp sin número: su teléfono normalizado a E.164 (solo dígitos, 7–15, sin 0
--     inicial). Se agrupan por (tenant, E.164); una bandeja por grupo y una por vía sin número.
--  2. En cada grupo la vía ACTIVA es la conectada > la predeterminada > la más reciente. Si el
--     grupo tiene dos vías del MISMO proveedor (una por proveedor y número), la repetida queda en
--     su propia bandeja sin número con el aviso "Vía repetida del mismo número".
--  3. Si ese E.164 ya es de otra inmobiliaria (datos de demo), la bandeja queda sin número y con
--     `last_error` "Número repetido en otra cuenta" (RAISE NOTICE con el conteo, se revisa a mano).
--  4. El predeterminado pasa al número (el de la vía predeterminada o, si no hay, el primero) y
--     la vía deja de serlo. Modo prueba apagado: nada cambia para lo que ya funcionaba.
--  5. El límite de números de cada inmobiliaria sube a lo que ya tenía (nunca se pierde una vía).
--  6. Resumen de las conversaciones (último mensaje y último entrante), por inmobiliaria.
-- Al final se crean los CHECK de 0300 que exigen número en toda vía de WhatsApp.
-- RLS forzada: como 0252, se quita y se restaura FORCE dentro de la misma transacción (ALTER
-- TABLE bloquea las tablas hasta el COMMIT: nadie ve el estado intermedio).
ALTER TABLE public.whatsapp_channels NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.whatsapp_numbers NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.tenants NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.conversations NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.messages NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- El límite se ajusta al final (paso 5) y el resumen no debe tocar `updated_at`.
ALTER TABLE public.whatsapp_numbers DISABLE TRIGGER trg_whatsapp_numbers_guard;
--> statement-breakpoint
ALTER TABLE public.conversations DISABLE TRIGGER set_updated_at;
--> statement-breakpoint
DO $$
DECLARE
  r record;
  v_number uuid;
  v_e164 text;
  v_taken boolean;
  v_repeated integer := 0;
  v_dup_route integer := 0;
BEGIN
  -- 1–3. Una bandeja por grupo, la vía activa primero (conectada > predeterminada > reciente).
  FOR r IN
    SELECT c.id, c.tenant_id, c.provider, c.name, c.status, c.is_default, c.created_at,
           CASE WHEN regexp_replace(coalesce(c.phone_number, ''), '[^0-9]', '', 'g') ~ '^[1-9][0-9]{6,14}$'
                THEN '+' || regexp_replace(c.phone_number, '[^0-9]', '', 'g') END AS e164
    FROM public.whatsapp_channels c
    WHERE c.channel_type = 'whatsapp' AND c.number_id IS NULL
    ORDER BY c.tenant_id, e164 NULLS LAST,
             (c.status = 'connected') DESC, c.is_default DESC, c.created_at DESC, c.id
  LOOP
    v_number := NULL;
    v_e164 := r.e164;
    IF v_e164 IS NOT NULL THEN
      SELECT n.id INTO v_number FROM public.whatsapp_numbers n
      WHERE n.tenant_id = r.tenant_id AND n.phone_e164 = v_e164;
      IF v_number IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.whatsapp_channels w WHERE w.number_id = v_number AND w.provider = r.provider
      ) THEN
        v_number := NULL;
        v_e164 := NULL;
        v_dup_route := v_dup_route + 1;
      END IF;
    END IF;
    IF v_number IS NULL THEN
      v_taken := v_e164 IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.whatsapp_numbers n
        WHERE n.phone_e164 = v_e164 AND n.archived_at IS NULL AND n.tenant_id <> r.tenant_id
      );
      IF v_taken THEN
        v_repeated := v_repeated + 1;
      END IF;
      INSERT INTO public.whatsapp_numbers (tenant_id, phone_e164, name, test_mode, last_error)
      VALUES (
        r.tenant_id,
        CASE WHEN v_taken THEN NULL ELSE v_e164 END,
        r.name,
        false,
        CASE
          WHEN v_taken THEN 'Número repetido en otra cuenta'
          WHEN r.e164 IS NOT NULL AND v_e164 IS NULL THEN 'Vía repetida del mismo número'
        END
      )
      RETURNING id INTO v_number;
    END IF;
    UPDATE public.whatsapp_channels SET number_id = v_number, is_default = false WHERE id = r.id;
    -- La primera vía de cada bandeja (la del orden de arriba) queda activa.
    UPDATE public.whatsapp_numbers SET active_channel_id = r.id
    WHERE id = v_number AND active_channel_id IS NULL;
    IF r.is_default THEN
      UPDATE public.whatsapp_numbers SET is_default = true
      WHERE id = v_number
        AND NOT EXISTS (
          SELECT 1 FROM public.whatsapp_numbers d WHERE d.tenant_id = r.tenant_id AND d.is_default
        );
    END IF;
  END LOOP;

  -- 4. Inmobiliarias sin predeterminado: el número más antiguo vigente.
  UPDATE public.whatsapp_numbers n SET is_default = true
  WHERE n.id IN (
    SELECT DISTINCT ON (x.tenant_id) x.id FROM public.whatsapp_numbers x
    WHERE x.archived_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.whatsapp_numbers d WHERE d.tenant_id = x.tenant_id AND d.is_default)
    ORDER BY x.tenant_id, x.created_at, x.id
  );

  -- 5. Límite: al menos lo que ya tenía cada inmobiliaria (nunca se pierde una vía).
  UPDATE public.tenants t
  SET whatsapp_numbers_limit = LEAST(50, GREATEST(t.whatsapp_numbers_limit, g.n))
  FROM (
    SELECT n.tenant_id, count(*)::int AS n FROM public.whatsapp_numbers n
    WHERE n.archived_at IS NULL GROUP BY n.tenant_id
  ) g
  WHERE t.id = g.tenant_id;

  IF v_repeated > 0 OR v_dup_route > 0 THEN
    RAISE NOTICE 'relleno: % número(s) repetido(s) en otra cuenta y % vía(s) repetida(s) del mismo número (revisar a mano)',
      v_repeated, v_dup_route;
  END IF;

  -- 6. Resumen de las conversaciones, una inmobiliaria a la vez.
  FOR r IN SELECT t.id FROM public.tenants t ORDER BY t.id LOOP
    UPDATE public.conversations c
    SET last_message_at = m.created_at,
        last_message_role = m.role,
        last_message_preview = left(m.content, 140)
    FROM (
      SELECT DISTINCT ON (conversation_id) conversation_id, created_at, role, content
      FROM public.messages
      WHERE tenant_id = r.id
      ORDER BY conversation_id, created_at DESC, id DESC
    ) m
    WHERE c.id = m.conversation_id AND c.tenant_id = r.id AND c.last_message_at IS NULL;

    UPDATE public.conversations c
    SET last_inbound_at = m.created_at
    FROM (
      SELECT DISTINCT ON (conversation_id) conversation_id, created_at
      FROM public.messages
      WHERE tenant_id = r.id AND role = 'user'
      ORDER BY conversation_id, created_at DESC, id DESC
    ) m
    WHERE c.id = m.conversation_id AND c.tenant_id = r.id AND c.last_inbound_at IS NULL;
  END LOOP;
END;
$$;
--> statement-breakpoint
ALTER TABLE public.whatsapp_numbers ENABLE TRIGGER trg_whatsapp_numbers_guard;
--> statement-breakpoint
ALTER TABLE public.conversations ENABLE TRIGGER set_updated_at;
--> statement-breakpoint
ALTER TABLE public.whatsapp_channels FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.whatsapp_numbers FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.tenants FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.conversations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.messages FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD CONSTRAINT "whatsapp_channels_number_check" CHECK ((channel_type = 'whatsapp') = (number_id IS NOT NULL));
--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD CONSTRAINT "whatsapp_channels_whatsapp_default_check" CHECK (channel_type <> 'whatsapp' OR NOT is_default);
