-- Citas (un año hacia atrás y dos meses hacia adelante), escalaciones, sugerencias de cierre y
-- solicitudes de titulares (Ley 1581).
INSERT INTO public.appointments (id, tenant_id, lead_id, property_id, scheduled_at, duration_minutes, status,
                                 assigned_to, notes, reminder_sent, created_at, updated_at)
SELECT carga.uid('a', x.i), carga.uid('t', x.t),
       carga.uid('l', carga.pick(x.t, x.i, 1, {{leads}}, {{leads_g}})),
       CASE WHEN carga.h(x.i, 2) < 0.9 THEN carga.uid('p', carga.pick(x.t, x.i, 3, {{properties}}, {{properties_g}})) END,
       x.at, (ARRAY[30, 45, 60])[1 + carga.hn(x.i, 4, 3)],
       CASE WHEN x.at < x.ahora THEN (ARRAY['completed','completed','completed','completed','cancelled','cancelled','no_show','escalated'])[1 + carga.hn(x.i, 5, 8)]
            ELSE (ARRAY['scheduled','scheduled','scheduled','confirmed','confirmed','pending_approval'])[1 + carga.hn(x.i, 5, 6)] END,
       CASE WHEN carga.h(x.i, 6) < 0.8 THEN carga.pick_user(x.t, x.i, 7) END,
       CASE WHEN carga.h(x.i, 8) < 0.3 THEN 'Llevar documentos del inmueble' END,
       x.at < x.ahora,
       x.at - (1 + carga.h(x.i, 9) * 10) * interval '1 day', x.at - interval '1 day'
FROM (
  SELECT i, carga.tenant_of(i, {{appointments_g}}) AS t, r.ahora,
         r.ahora + interval '9 hours' + ((carga.h(i, 10) * 425 - 365)::int) * interval '1 day'
                 + (carga.hn(i, 11, 20) * 30) * interval '1 minute' AS at
  FROM generate_series(1, {{appointments}}) AS i CROSS JOIN carga.ref r
) x;

INSERT INTO public.escalations (id, tenant_id, ticket_number, lead_id, conversation_id, property_id, reason,
                                reason_detail, problem_category, priority, status, origin, assigned_to, assigned_at,
                                resolved_at, closed_at, resolution_notes, history, created_at, updated_at)
SELECT carga.uid('e', x.i), carga.uid('t', x.t), 'ESC-' || lpad(carga.rank_of(x.i, {{escalations_g}})::text, 5, '0'),
       carga.uid('l', x.li), carga.uid('c', x.li),
       CASE WHEN carga.h(x.i, 2) < 0.5 THEN carga.uid('p', carga.pick(x.t, x.i, 3, {{properties}}, {{properties_g}})) END,
       carga.one(ARRAY['user_request','complex_question','complaint','negotiation','timeout','frustration','closing','unanswered','other'], x.i, 4),
       CASE WHEN carga.h(x.i, 5) < 0.5 THEN 'El cliente pidió hablar con un asesor sobre el precio.' END,
       CASE WHEN carga.h(x.i, 6) < 0.15 THEN carga.one(ARRAY['plomeria','electricidad','cerrajeria','otro'], x.i, 7) END,
       CASE WHEN carga.h(x.i, 8) < 0.70 THEN 'normal' WHEN carga.h(x.i, 8) < 0.92 THEN 'high' ELSE 'critical' END,
       x.estado,
       CASE WHEN carga.h(x.i, 9) < 0.8 THEN 'automatic' ELSE 'manual' END,
       CASE WHEN x.estado <> 'open' THEN carga.pick_user(x.t, x.i, 10) END,
       CASE WHEN x.estado <> 'open' THEN x.created_at + interval '1 hour' END,
       CASE WHEN x.estado IN ('resolved','closed') THEN x.created_at + interval '2 days' END,
       CASE WHEN x.estado = 'closed' THEN x.created_at + interval '3 days' END,
       CASE WHEN x.estado IN ('resolved','closed') THEN 'Se atendió al cliente y quedó conforme.' END,
       '[]'::jsonb, x.created_at, x.created_at + interval '1 hour'
FROM (
  SELECT i, carga.tenant_of(i, {{escalations_g}}) AS t,
         -- El k-ésimo lead de la inmobiliaria (único: idx_escalations_unique_open no admite dos abiertas iguales).
         carga.index_of(carga.tenant_of(i, {{escalations_g}}), carga.rank_of(i, {{escalations_g}}), {{leads_g}}) AS li,
         (ARRAY['open','open','open','in_progress','in_progress','resolved','resolved','resolved','resolved','resolved',
                'resolved','resolved','closed','closed','closed','closed','closed','closed','closed','closed'])[1 + carga.hn(i, 11, 20)] AS estado,
         r.ahora - (power(carga.h(i, 12), 2) * 700) * interval '1 day' AS created_at
  FROM generate_series(1, {{escalations}}) AS i CROSS JOIN carga.ref r
) x;

-- Sugerencias de cierre pendientes: 1 de cada 50 leads.
INSERT INTO public.lead_close_suggestions (id, tenant_id, lead_id, suggested_status, reason, conversation_id, evidence_text,
                                           evidence_at, status, created_at, updated_at)
SELECT carga.uid('cs', i), carga.uid('t', carga.tenant_of(i, {{leads_g}})), carga.uid('l', i),
       CASE WHEN i % 100 = 0 THEN 'won' ELSE 'lost' END, 'El cliente dijo que ya compró en otro lado.',
       carga.uid('c', i), 'Ya compré, gracias', r.ahora - interval '2 days', 'pending',
       r.ahora - interval '2 days', r.ahora - interval '2 days'
FROM generate_series(50, {{leads}}, 50) AS i CROSS JOIN carga.ref r;

-- Solicitudes de titulares: 1 de cada 50 leads (desplazado), 30 % abiertas.
INSERT INTO public.data_subject_requests (id, tenant_id, lead_id, subject_ref, kind, topic, channel, origin, status,
                                          received_on, due_on, notes, resolution, closed_at, created_at, updated_at)
SELECT carga.uid('dsr', i), carga.uid('t', carga.tenant_of(i, {{leads_g}})), carga.uid('l', i), carga.uid('l', i),
       CASE WHEN carga.h(i, 1) < 0.7 THEN 'query' ELSE 'claim' END,
       carga.one(ARRAY['access','update','rectification','suppression','revocation','proof','other'], i, 2),
       carga.one(ARRAY['whatsapp','email','phone','web'], i, 3), 'panel',
       CASE WHEN carga.h(i, 4) < 0.3 THEN 'open' ELSE 'closed' END,
       (r.ahora - carga.hn(i, 5, 600) * interval '1 day')::date,
       (r.ahora - carga.hn(i, 5, 600) * interval '1 day')::date + 15,
       'Solicitud registrada desde el panel.',
       CASE WHEN carga.h(i, 4) >= 0.3 THEN 'Se respondió al titular por el mismo canal.' END,
       CASE WHEN carga.h(i, 4) >= 0.3 THEN r.ahora - carga.hn(i, 5, 600) * interval '1 day' + interval '5 days' END,
       r.ahora - carga.hn(i, 5, 600) * interval '1 day', r.ahora - carga.hn(i, 5, 600) * interval '1 day'
FROM generate_series(25, {{leads}}, 50) AS i CROSS JOIN carga.ref r;
