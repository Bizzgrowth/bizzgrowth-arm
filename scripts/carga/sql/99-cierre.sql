-- Contadores por inmobiliaria (los triggers estaban apagados durante la carga) y limpieza de
-- los ayudantes. El VACUUM ANALYZE lo hace el runner (no corre dentro de una transacción).

-- `has_public_image` (0221) lo mantienen triggers, apagados durante la carga: sin esto el portal
-- quedaba vacío. Mismo relleno que la migración, con un índice temporal: los índices
-- secundarios están quitados durante la carga y sin él cada foto recorría property_media entera.
CREATE INDEX carga_tmp_media_url ON public.property_media (tenant_id, url);
UPDATE public.properties p
   SET has_public_image = true
 WHERE cardinality(p.images) > 0 AND public.property_has_public_image(p.tenant_id, p.images);
DROP INDEX public.carga_tmp_media_url;

INSERT INTO public.tenant_counters (tenant_id, kind, value)
SELECT tenant_id, 'property_code', count(*)::int FROM public.properties GROUP BY tenant_id
ON CONFLICT (tenant_id, kind) DO UPDATE SET value = excluded.value;

INSERT INTO public.tenant_counters (tenant_id, kind, value)
SELECT tenant_id, 'escalation_ticket', count(*)::int FROM public.escalations GROUP BY tenant_id
ON CONFLICT (tenant_id, kind) DO UPDATE SET value = excluded.value;

DROP SCHEMA carga CASCADE;
