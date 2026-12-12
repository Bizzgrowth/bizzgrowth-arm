-- Propietarios, propiedades y su multimedia procesada.
CREATE TABLE carga.ciudades (idx int PRIMARY KEY, city text, state text, lat float8, lng float8, zones text[]);
INSERT INTO carga.ciudades VALUES
  (1, 'Bogotá', 'Cundinamarca', 4.65, -74.08, ARRAY['Chapinero','Usaquén','Suba','Teusaquillo','Kennedy','Cedritos','Chicó','Salitre']),
  (2, 'Medellín', 'Antioquia', 6.24, -75.58, ARRAY['El Poblado','Laureles','Belén','Envigado','Sabaneta','Estadio']),
  (3, 'Cali', 'Valle del Cauca', 3.43, -76.52, ARRAY['Granada','Ciudad Jardín','San Fernando','El Peñón','Pance']),
  (4, 'Barranquilla', 'Atlántico', 10.98, -74.80, ARRAY['Riomar','El Prado','Alto Prado','Villa Country']),
  (5, 'Cartagena', 'Bolívar', 10.40, -75.51, ARRAY['Bocagrande','Manga','Crespo','Castillogrande']),
  (6, 'Bucaramanga', 'Santander', 7.12, -73.12, ARRAY['Cabecera','Sotomayor','Lagos']),
  (7, 'Pereira', 'Risaralda', 4.81, -75.69, ARRAY['Pinares','Álamos','Cerritos']),
  (8, 'Santa Marta', 'Magdalena', 11.24, -74.20, ARRAY['Rodadero','Bello Horizonte','Pozos Colorados']),
  (9, 'Manizales', 'Caldas', 5.07, -75.52, ARRAY['Palermo','Chipre','La Francia']),
  (10, 'Villavicencio', 'Meta', 4.14, -73.63, ARRAY['Barzal','La Esperanza','El Buque']);

-- Ciudad ponderada: Bogotá 30 %, Medellín 20 %, Cali 12 %, Barranquilla 9 %, Cartagena 8 %, …
CREATE FUNCTION carga.city_idx(i bigint) RETURNS int
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT (ARRAY[1,1,1,1,1,1,2,2,2,2,3,3,4,4,5,5,6,7,8,9,10,1,2,3,6,7,8,9,10,1,2,4,5,1,2,3,1,1,2,10])[1 + carga.hn(i, 2, 40)] $$;

INSERT INTO public.owners (id, tenant_id, name, phone, email, contact_phones, availability_notes,
                           requires_visit_approval, created_at, updated_at)
SELECT carga.uid('o', i), carga.uid('t', carga.tenant_of(i, {{owners_g}})),
       carga.one(ARRAY['Carlos','María','José','Luz','Pedro','Sandra','Juan','Gloria','Fernando','Diana'], i, 1)
         || ' ' || carga.one(ARRAY['García','Hernández','Ramírez','Moreno','Rojas','Vargas','Castro','Ortiz'], i, 2)
         || ' ' || carga.one(ARRAY['Suárez','Mejía','Restrepo','Cárdenas','Ospina','Quintero'], i, 3),
       '+5760' || lpad(i::text, 8, '0'),
       CASE WHEN carga.h(i, 4) < 0.6 THEN 'propietario' || i || '@correo.test' END,
       '[]'::jsonb,
       CASE WHEN carga.h(i, 5) < 0.3 THEN 'Disponible entre semana en la tarde' END,
       carga.h(i, 6) < 0.2,
       (SELECT ahora FROM carga.ref) - (carga.h(i, 7) * 1000) * interval '1 day',
       (SELECT ahora FROM carga.ref) - (carga.h(i, 8) * 30) * interval '1 day'
FROM generate_series(1, {{owners}}) AS i;

INSERT INTO public.properties (
  id, tenant_id, property_code, title, description, property_type, operation_type, is_for_sale, is_for_rent,
  price, rent_price, admin_fee, currency, address, city, state, country, zone, latitude, longitude,
  location_precision, bedrooms, bathrooms, parking_spots, total_area, built_area, year_built, stratum,
  amenities, images, videos, status, is_featured, view_count, last_viewed_at, owner_id, created_by,
  moderation_status, created_at, updated_at)
SELECT x.id, x.tenant_id, 'PROP-' || lpad(x.rnk::text, 5, '0'),
       initcap(x.tipo_es) || ' en ' || CASE x.op WHEN 'sale' THEN 'venta' ELSE 'arriendo' END || ' en ' || x.zone,
       'Hermos' || CASE WHEN x.tipo IN ('house','office','warehouse') THEN 'a ' ELSE 'o ' END || x.tipo_es
         || ' ubicad' || CASE WHEN x.tipo IN ('house','office','warehouse') THEN 'a' ELSE 'o' END || ' en ' || x.zone || ', ' || x.city
         || '. ' || carga.one(ARRAY['Excelente iluminación natural y vista panorámica.','Cerca a centros comerciales, colegios y transporte público.',
                                  'Conjunto cerrado con vigilancia las 24 horas.','Recién remodelado, cocina integral y pisos en madera.',
                                  'Ideal para familias, zona tranquila y arborizada.','Acabados de lujo y excelente distribución.'], x.i, 40)
         || ' ' || carga.one(ARRAY['Parqueadero cubierto y depósito.','Zonas húmedas y gimnasio.','Balcón con vista a la montaña.',
                                  'Amplio patio y zona de ropas.','A pocos minutos del centro.','Administración incluida.'], x.i, 41),
       x.tipo, x.op, x.op = 'sale' OR carga.h(x.i, 8) < 0.08, x.op = 'rent' OR carga.h(x.i, 8) > 0.95,
       CASE WHEN x.op = 'sale' THEN x.venta ELSE x.canon END,
       CASE WHEN x.op = 'rent' OR carga.h(x.i, 8) > 0.95 THEN x.canon END,
       CASE WHEN carga.h(x.i, 9) < 0.6 THEN round((80000 + carga.h(x.i, 10) * 900000)::numeric, -3) END,
       'COP',
       'Calle ' || (1 + carga.hn(x.i, 11, 150)) || ' # ' || (1 + carga.hn(x.i, 12, 99)) || '-' || (1 + carga.hn(x.i, 13, 99)),
       x.city, x.state, 'Colombia', x.zone,
       CASE WHEN carga.h(x.i, 14) < 0.9 THEN round((x.lat + (carga.h(x.i, 15) - 0.5) * 0.12)::numeric, 6) END,
       CASE WHEN carga.h(x.i, 14) < 0.9 THEN round((x.lng + (carga.h(x.i, 16) - 0.5) * 0.12)::numeric, 6) END,
       CASE WHEN carga.h(x.i, 17) < 0.3 THEN 'exact' ELSE 'approximate' END,
       CASE WHEN x.tipo IN ('land','commercial','warehouse','office') THEN 0 ELSE 1 + carga.hn(x.i, 18, 5)::int END,
       1 + carga.hn(x.i, 19, 3), carga.hn(x.i, 20, 3)::int,
       round((35 + carga.h(x.i, 21) * 320)::numeric, 2), round((30 + carga.h(x.i, 21) * 290)::numeric, 2),
       1970 + carga.hn(x.i, 22, 55)::int, 1 + carga.hn(x.i, 23, 6)::int,
       ARRAY(SELECT a FROM unnest(ARRAY['piscina','gimnasio','ascensor','portería','parqueadero','balcón','terraza','bbq',
                                        'zona verde','salón comunal']) WITH ORDINALITY AS u(a, o)
             WHERE carga.h(x.i, 50 + o::int) < 0.35),
       CASE WHEN carga.h(x.i, 24) < 0.05 THEN '{}'::text[]
            WHEN x.i % 3 = 0 THEN ARRAY(SELECT '/media/' || x.tenant_id || '/properties/' || carga.uid('m', x.i * 10 + k) || '/image.webp'
                                        FROM generate_series(1, 3) AS k)
            ELSE ARRAY(SELECT 'https://img.carga.test/p/' || x.i || '/' || k || '.jpg' FROM generate_series(1, 3) AS k) END,
       '{}'::text[],
       CASE WHEN carga.h(x.i, 5) < 0.80 THEN 'active' WHEN carga.h(x.i, 5) < 0.88 THEN 'inactive'
            WHEN carga.h(x.i, 5) < 0.95 THEN 'sold' ELSE 'rented' END,
       carga.h(x.i, 25) < 0.05, carga.hn(x.i, 26, 500)::int,
       CASE WHEN carga.h(x.i, 27) < 0.7 THEN x.created_at + (x.ahora - x.created_at) * carga.h(x.i, 28) END,
       CASE WHEN carga.h(x.i, 29) < 0.7 THEN carga.uid('o', carga.pick(x.t, x.i, 30, {{owners}}, {{owners_g}})) END,
       carga.pick_user(x.t, x.i, 31),
       -- (0291): la moderación ya no retiene; solo la plataforma puede ocultar (`hidden`).
       CASE WHEN carga.h(x.i, 6) < 0.995 THEN 'approved' ELSE 'hidden' END,
       x.created_at, x.created_at + (x.ahora - x.created_at) * carga.h(x.i, 32)
FROM (
  SELECT i, t, carga.uid('t', t) AS tenant_id, carga.uid('p', i) AS id, carga.rank_of(i, {{properties_g}}) AS rnk,
         c.city, c.state, c.lat, c.lng, carga.one(c.zones, i, 3) AS zone, r.ahora,
         CASE WHEN carga.h(i, 4) < 0.6 THEN 'sale' ELSE 'rent' END AS op,
         tp.tipo, tp.tipo_es,
         round((150000000 + power(carga.h(i, 7), 2) * 2350000000)::numeric, -6) AS venta,
         round((800000 + power(carga.h(i, 7), 2) * 14200000)::numeric, -4) AS canon,
         r.ahora - (power(carga.h(i, 33), 1.5) * 1080) * interval '1 day' AS created_at
  FROM generate_series(1, {{properties}}) AS i
  CROSS JOIN LATERAL (SELECT carga.tenant_of(i, {{properties_g}}) AS t) tt
  JOIN carga.ciudades c ON c.idx = carga.city_idx(i)
  CROSS JOIN carga.ref r
  CROSS JOIN LATERAL (
    SELECT (ARRAY['apartment','apartment','apartment','apartment','apartment','house','house','house','commercial',
                  'office','land','warehouse'])[1 + carga.hn(i, 1, 12)] AS tipo) t1
  CROSS JOIN LATERAL (
    SELECT t1.tipo, CASE t1.tipo WHEN 'apartment' THEN 'apartamento' WHEN 'house' THEN 'casa' WHEN 'commercial' THEN 'local'
                    WHEN 'office' THEN 'oficina' WHEN 'land' THEN 'lote' ELSE 'bodega' END AS tipo_es) tp
) x;

-- Fotos procesadas (un tercio de las propiedades): el catálogo comprueba que estén listas.
INSERT INTO public.property_media (id, tenant_id, kind, status, url, storage_key, mime_type, size_bytes,
                                   output_bytes, width, height, progress, processed_at, created_by,
                                   moderation_status, created_at, updated_at)
SELECT carga.uid('m', p.i * 10 + k), carga.uid('t', p.t), 'image', 'ready',
       '/media/' || carga.uid('t', p.t) || '/properties/' || carga.uid('m', p.i * 10 + k) || '/image.webp',
       'properties/' || carga.uid('m', p.i * 10 + k) || '/image.webp', 'image/webp', 350000, 180000, 1600, 1067, 100,
       r.ahora - interval '30 days', carga.pick_user(p.t, p.i, 31), 'approved',
       r.ahora - interval '30 days', r.ahora - interval '30 days'
FROM (SELECT i, carga.tenant_of(i, {{properties_g}}) AS t FROM generate_series(3, {{properties}}, 3) AS i
      WHERE carga.h(i, 24) >= 0.05) p
CROSS JOIN generate_series(1, 3) AS k
CROSS JOIN carga.ref r;
