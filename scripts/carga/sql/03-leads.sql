-- Leads, conversaciones (una por lead), mensajes, memoria del asistente y propiedades vistas.
-- 90 % WhatsApp, 7 % Instagram, 3 % Messenger. Fechas sesgadas hacia lo reciente.
INSERT INTO public.leads (id, tenant_id, phone, channel, channel_user_id, channel_handle, name, email, status, score,
                          preferences, assigned_to, source, tags, notes, last_contact_at, conversation_summary,
                          properties_viewed, over_plan, verified_at, verified_via, created_at, updated_at)
SELECT x.id, carga.uid('t', x.t),
       CASE WHEN x.canal = 'whatsapp' OR carga.h(x.i, 3) < 0.4 THEN '+573' || lpad(x.i::text, 9, '0') END,
       x.canal,
       CASE WHEN x.canal <> 'whatsapp' THEN x.canal || '-' || x.i END,
       CASE WHEN x.canal = 'instagram' THEN '@cliente' || x.i END,
       CASE WHEN carga.h(x.i, 4) < 0.92 THEN
         carga.one(ARRAY['Valentina','Santiago','Sofía','Sebastián','Isabella','Mateo','Mariana','Nicolás','Gabriela',
                         'Samuel','Daniela','Alejandro','Laura','Felipe','Catalina','Juan Pablo'], x.i, 5)
         || ' ' || carga.one(ARRAY['Gómez','Rodríguez','Pérez','Martínez','López','Díaz','Torres','Ramírez','Sánchez',
                                   'Moreno','Jiménez','Rojas','Vargas','Castro'], x.i, 6) END,
       CASE WHEN carga.h(x.i, 7) < 0.4 THEN 'cliente' || x.i || '@correo.test' END,
       x.estado,
       carga.hn(x.i, 9, 101)::int,
       jsonb_build_object('presupuesto_max', (100 + carga.hn(x.i, 10, 900)) * 1000000,
                          'ciudad', carga.one(ARRAY['Bogotá','Medellín','Cali','Barranquilla'], x.i, 11)),
       CASE WHEN carga.h(x.i, 12) < 0.7 THEN carga.pick_user(x.t, x.i, 13) END,
       CASE WHEN x.canal <> 'whatsapp' THEN x.canal
            ELSE (ARRAY['whatsapp','whatsapp','whatsapp','whatsapp','whatsapp','whatsapp','web','web','manual','referral'])[1 + carga.hn(x.i, 14, 10)] END,
       CASE WHEN carga.h(x.i, 15) < 0.25 THEN ARRAY[carga.one(ARRAY['inversionista','urgente','referido','vip','extranjero'], x.i, 16)]
            ELSE '{}'::text[] END,
       CASE WHEN carga.h(x.i, 17) < 0.2 THEN 'Busca algo cerca al trabajo, prefiere piso alto.' END,
       x.created_at + (x.ahora - x.created_at) * carga.h(x.i, 18),
       CASE WHEN carga.h(x.i, 19) < 0.3 THEN 'Cliente interesado en apartamento de 2 habitaciones con parqueadero.' END,
       '[]'::jsonb, false,
       CASE WHEN carga.h(x.i, 20) >= 0.03 THEN x.created_at END,
       CASE WHEN carga.h(x.i, 20) >= 0.03 THEN 'origin' END,
       x.created_at, x.created_at + (x.ahora - x.created_at) * carga.h(x.i, 21)
FROM (
  SELECT i, carga.tenant_of(i, {{leads_g}}) AS t, carga.uid('l', i) AS id, r.ahora,
         CASE WHEN carga.h(i, 1) < 0.90 THEN 'whatsapp' WHEN carga.h(i, 1) < 0.97 THEN 'instagram' ELSE 'messenger' END AS canal,
         (ARRAY['new','new','new','new','new','new','contacted','contacted','contacted','contacted','qualified','qualified',
                'qualified','interested','interested','negotiating','won','won','lost','lost'])[1 + carga.hn(i, 8, 20)] AS estado,
         r.ahora - (power(carga.h(i, 2), 2) * 900) * interval '1 day' AS created_at
  FROM generate_series(1, {{leads}}) AS i CROSS JOIN carga.ref r
) x;

INSERT INTO public.conversations (id, tenant_id, lead_id, status, started_at, ended_at, bot_paused, bot_paused_at,
                                  bot_paused_reason, created_at, updated_at)
SELECT carga.uid('c', l.i), l.tenant_id, l.id, l.estado,
       l.created_at, CASE WHEN l.estado = 'closed' THEN l.updated_at END,
       carga.h(l.i, 41) < 0.03, CASE WHEN carga.h(l.i, 41) < 0.03 THEN l.updated_at END,
       CASE WHEN carga.h(l.i, 41) < 0.03 THEN 'human_takeover' END,
       l.created_at, l.updated_at
FROM (
  -- Mismas fórmulas de fecha que el lead (sin JOIN: las tablas recién cargadas no tienen estadísticas).
  SELECT y.*, y.created_at + (y.ahora - y.created_at) * carga.h(y.i, 21) AS updated_at
  FROM (
    SELECT g.i, carga.uid('t', carga.tenant_of(g.i, {{leads_g}})) AS tenant_id, carga.uid('l', g.i) AS id, r.ahora,
           CASE WHEN carga.h(g.i, 40) < 0.5 THEN 'closed' WHEN carga.h(g.i, 40) < 0.95 THEN 'active' ELSE 'escalated' END AS estado,
           r.ahora - (power(carga.h(g.i, 2), 2) * 900) * interval '1 day' AS created_at
    FROM generate_series(1, {{leads}}) AS g(i) CROSS JOIN carga.ref r
  ) y
) l;

-- Mensajes: ~3 por conversación (repartidos en turno) + 100 conversaciones largas de la
-- inmobiliaria grande con {{long_messages}} mensajes cada una (historial y paginación).
INSERT INTO public.messages (id, tenant_id, conversation_id, role, content, whatsapp_message_id, tokens_used,
                             delivery_status, created_at)
SELECT carga.uid('msg', m.k), carga.uid('t', carga.tenant_of(m.ci, {{leads_g}})), carga.uid('c', m.ci),
       CASE WHEN m.seq % 2 = 1 THEN 'user' ELSE 'assistant' END,
       CASE WHEN m.seq % 2 = 1 THEN
         carga.one(ARRAY['Hola, me interesa el apartamento que vi en el portal','¿Todavía está disponible?',
                         '¿Cuánto es la administración?','¿Aceptan mascotas?','Quisiera agendar una visita el sábado',
                         'Busco algo de 3 habitaciones en el norte','¿Tiene parqueadero?'], m.k, 1)
       ELSE carga.one(ARRAY['¡Hola! Claro que sí, te cuento los detalles del inmueble.','Sí, sigue disponible. ¿Quieres visitarlo?',
                            'La administración es de 350.000 pesos mensuales.','Te comparto otras opciones similares en la zona.',
                            'Perfecto, te agendo la visita. ¿A qué hora te queda bien?'], m.k, 2) END,
       CASE WHEN m.seq % 2 = 1 THEN 'wamid.carga.' || m.k END,
       CASE WHEN m.seq % 2 = 0 THEN 120 + carga.hn(m.k, 3, 400)::int ELSE 0 END,
       CASE WHEN m.seq % 2 = 0 THEN 'read' END,
       r.ahora - (power(carga.h(m.ci, 2), 2) * 900) * interval '1 day' + (m.seq * interval '3 minutes')
FROM (
  SELECT k, ((k - 1) % {{leads}}) + 1 AS ci, ((k - 1) / {{leads}}) + 1 AS seq FROM generate_series(1, {{messages}}) AS k
  UNION ALL
  SELECT {{messages}} + (ci - 1) * {{long_messages}} + s, ci, 10 + s
  FROM generate_series(1, 100) AS ci, generate_series(1, {{long_messages}}) AS s
) m
CROSS JOIN carga.ref r;

-- Memoria del asistente: 1 de cada 5 leads.
INSERT INTO public.lead_memory (lead_id, tenant_id, summary, summarized_messages, profile, created_at, updated_at)
SELECT carga.uid('l', i), carga.uid('t', carga.tenant_of(i, {{leads_g}})),
       'Busca apartamento en arriendo, presupuesto medio, prefiere el norte.', 6,
       jsonb_build_object('operacion', 'rent', 'habitaciones', 2), r.ahora - interval '5 days', r.ahora - interval '5 days'
FROM generate_series(5, {{leads}}, 5) AS i CROSS JOIN carga.ref r;

-- Cada lead vio una propiedad de su inmobiliaria.
INSERT INTO public.lead_property_views (id, tenant_id, lead_id, property_id, viewed_at, source, created_at)
SELECT carga.uid('lpv', i), carga.uid('t', t), carga.uid('l', i),
       carga.uid('p', carga.pick(t, i, 60, {{properties}}, {{properties_g}})),
       r.ahora - carga.h(i, 61) * interval '200 days', 'bot', r.ahora - carga.h(i, 61) * interval '200 days'
FROM (SELECT i, carga.tenant_of(i, {{leads_g}}) AS t FROM generate_series(1, {{leads}}) AS i) x CROSS JOIN carga.ref r;
