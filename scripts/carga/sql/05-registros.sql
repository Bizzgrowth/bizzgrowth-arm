-- Tablas de registro que crecen sin fin: auditoría (3 años), outbox, deduplicación de entrantes,
-- consentimientos, logs del monitor y de notificaciones.
INSERT INTO public.audit_log (id, tenant_id, actor_user_id, actor_type, action, entity, entity_id, diff, ip, created_at)
SELECT carga.uid('au', i), carga.uid('t', t), carga.pick_user(t, i, 1),
       CASE WHEN carga.h(i, 2) < 0.75 THEN 'user' WHEN carga.h(i, 2) < 0.97 THEN 'system' ELSE 'api_key' END,
       x.entity || '.' || carga.one(ARRAY['created','updated','updated','updated','deleted','status_changed'], i, 4),
       x.entity, carga.uid(left(x.entity, 1), 1 + carga.hn(i, 5, 1000))::text,
       jsonb_build_object('status', jsonb_build_object('from', 'new', 'to', 'contacted')),
       ('10.' || carga.hn(i, 6, 255) || '.' || carga.hn(i, 7, 255) || '.' || carga.hn(i, 8, 255))::inet,
       r.ahora - (carga.h(i, 9) * 1095) * interval '1 day'
FROM (SELECT i, carga.tenant_of(i, {{audit_g}}) AS t,
             carga.one(ARRAY['lead','lead','lead','property','property','appointment','escalation','owner','user','settings'], i, 3) AS entity
      FROM generate_series(1, {{audit}}) AS i) x
CROSS JOIN carga.ref r;

-- Outbox: casi todo procesado; 0,5 % pendiente y 0,1 % muerto (el monitor los cuenta).
INSERT INTO public.outbox_events (id, tenant_id, type, payload, attempts, available_at, processed_at, last_error,
                                  created_at, dead_at)
SELECT carga.uid('ob', i), carga.uid('t', carga.tenant_of(i, {{outbox_g}})),
       carga.one(ARRAY['lead.created','lead.updated','appointment.created','escalation.created','property.updated'], i, 1),
       jsonb_build_object('id', carga.uid('l', i)),
       CASE WHEN carga.h(i, 2) < 0.994 THEN 1 ELSE 3 END,
       x.at, CASE WHEN carga.h(i, 2) < 0.994 THEN x.at + interval '2 seconds' END,
       CASE WHEN carga.h(i, 2) >= 0.994 THEN 'timeout' END,
       x.at, CASE WHEN carga.h(i, 2) >= 0.999 THEN x.at + interval '1 hour' END
FROM (SELECT i, r.ahora - (carga.h(i, 3) * 180) * interval '1 day' AS at
      FROM generate_series(1, {{outbox}}) AS i CROSS JOIN carga.ref r) x;

INSERT INTO public.inbound_dedup (provider, message_id, tenant_id, received_at)
SELECT CASE WHEN i % 50 = 0 THEN 'stripe' ELSE 'evolution' END, 'wamid.dedup.' || i,
       carga.uid('t', carga.tenant_of(i, {{dedup_g}})), r.ahora - (carga.h(i, 1) * 365) * interval '1 day'
FROM generate_series(1, {{dedup}}) AS i CROSS JOIN carga.ref r;

INSERT INTO public.consent_records (id, tenant_id, subject_type, subject_id, purpose, channel, consent_version, text_sha256,
                                    document, document_version, ip, user_agent, created_at)
SELECT carga.uid('cr', i), carga.uid('t', carga.tenant_of(i, {{leads_g}})), 'lead', carga.uid('l', i),
       CASE WHEN i % 3 = 0 THEN 'portal_interest' ELSE 'messaging_notice' END,
       CASE WHEN i % 3 = 0 THEN 'web' ELSE 'whatsapp' END,
       '2026-01', md5('texto' || (i % 3)) || md5('version' || (i % 3)),
       CASE WHEN i % 3 = 0 THEN 'privacy' ELSE 'notice' END, '1',
       CASE WHEN i % 3 = 0 THEN ('181.' || carga.hn(i, 1, 255) || '.' || carga.hn(i, 2, 255) || '.1')::inet END,
       CASE WHEN i % 3 = 0 THEN 'Mozilla/5.0 (Linux; Android 14)' END,
       r.ahora - (carga.h(i, 3) * 700) * interval '1 day'
FROM generate_series(2, {{leads}}, 2) AS i CROSS JOIN carga.ref r;

INSERT INTO public.monitor_process_logs (id, logged_at, tenant_id, phone, lead_id, whatsapp_msg_id, step, status,
                                         duration_ms, details)
SELECT carga.uid('mon', i), r.ahora - (carga.h(i, 1) * 180) * interval '1 day',
       carga.uid('t', t), '+573' || lpad(carga.pick(t, i, 2, {{leads}}, {{leads_g}})::text, 9, '0'),
       carga.uid('l', carga.pick(t, i, 2, {{leads}}, {{leads_g}})), 'wamid.carga.' || i,
       carga.one(ARRAY['inbound','agent','tool:buscar_propiedades','tool:agendar_cita','send'], i, 3),
       CASE WHEN carga.h(i, 4) < 0.97 THEN 'ok' ELSE 'error' END,
       50 + carga.hn(i, 5, 3000)::int,
       CASE WHEN carga.h(i, 4) >= 0.97 THEN jsonb_build_object('error', 'timeout del proveedor') END
FROM (SELECT i, carga.tenant_of(i, {{monitor_g}}) AS t FROM generate_series(1, {{monitor}}) AS i) x CROSS JOIN carga.ref r;

INSERT INTO public.notification_logs (id, tenant_id, channel, template_name, recipient_phone, recipient_name, recipient_type,
                                      related_type, related_id, status, created_at)
SELECT carga.uid('nl', i), carga.uid('t', carga.tenant_of(i, {{appointments_g}})), 'evolution_whatsapp', 'recordatorio_cita',
       '+57311' || lpad(i::text, 7, '0'), 'Cliente', 'client', 'appointment', carga.uid('a', i),
       CASE WHEN carga.h(i, 1) < 0.97 THEN 'sent' ELSE 'failed' END,
       r.ahora - (carga.h(i, 2) * 365) * interval '1 day'
FROM generate_series(1, {{appointments}}) AS i CROSS JOIN carga.ref r;
