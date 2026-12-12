# db/seed — datos de desarrollo

`npm run db:seed` (desde la raíz o en `apps/api`). Requiere `DATABASE_ADMIN_URL` (rol
`app_admin`) y la base migrada (`npm run db:migrate`). **Se niega a correr con
`NODE_ENV=production`.**

- **Idempotente**: ids deterministas (`ids.ts`) + `ON CONFLICT DO NOTHING`. Correrlo otra vez
  no duplica ni pisa cambios hechos a mano; si se borra algo, lo vuelve a crear. Excepción:
  las `images` de las propiedades del seed se vuelven a escribir en cada corrida (así una BD
  existente recibe las fotos vigentes).
- Todo es ficticio (dominios `.test`, teléfonos inventados). No contiene secretos reales: el
  canal de WhatsApp queda `disconnected` sin credenciales y la clave API es inutilizable.
- Si `STORAGE_LOCAL_PATH` está definida, copia `assets/*.webp` a
  `<STORAGE_LOCAL_PATH>/seed/`; las propiedades apuntan a `/media/seed/*.webp` (4-6 fotos
  por propiedad según su tipo, portada = exterior; ver `images.ts`).

## Datos de demostración (`demo/`)

`npm run db:seed` (CLI) siembra además, por inmobiliaria, ~100 leads repartidos en las últimas 12
semanas (tendencia creciente con variación semanal; los viejos ya cerrados, los recientes
nuevos/calificados), orígenes whatsapp/web/referido/manual, puntajes coherentes con el estado,
nombres y celulares colombianos ficticios, asesor asignado, preferencias ligadas a una propiedad
real del tenant, vistas de propiedades, ~70 conversaciones con ~400 mensajes (cliente, asistente y
asesor, las escaladas con el Empleado IA en pausa), 14 escalaciones (`ESC-00004`…`ESC-00017`, prioridades y
estados variados, automáticas y de mantenimiento), 3 propietarios y 6 propiedades más
(`PROP-00016`…`PROP-00021`, 21 en total) y ~60 citas (pasadas completadas/canceladas/no asistió y
futuras programadas/confirmadas/pendientes de aprobación, repartidas en 4 semanas, más una hoy).
`SEED_DEMO=0` lo desactiva. `seedDatabase(db)` sin opciones (pruebas) NO lo incluye. Determinista
(azar sembrado por inmobiliaria, ids con `seedId`) e idempotente; las fechas son relativas al
momento de la corrida, así que re-sembrar otro día solo puede añadir alguna cita de la agenda futura.

## Usuarios (solo desarrollo)

| Tenant (slug)                                        | Rol       | Correo                             | Contraseña       |
| ---------------------------------------------------- | --------- | ---------------------------------- | ---------------- |
| Andina Propiedades (`andina-propiedades`) — Medellín | admin     | `admin@andina-propiedades.test`    | `Admin123!Dev`   |
|                                                      | agent     | `agente@andina-propiedades.test`   | `Agente123!Dev`  |
|                                                      | read_only | `consulta@andina-propiedades.test` | `Lectura123!Dev` |
| Caribe Hogar (`caribe-hogar`) — Barranquilla         | admin     | `admin@caribe-hogar.test`          | `Admin123!Dev`   |
|                                                      | agent     | `agente@caribe-hogar.test`         | `Agente123!Dev`  |
|                                                      | read_only | `consulta@caribe-hogar.test`       | `Lectura123!Dev` |

Las contraseñas se guardan con argon2id en `auth.account` (proveedor `credential`), igual que
las crea Better Auth con `src/lib/password.ts`.

Si necesitas cuentas adicionales por rol para una demo, créalas con SQL aparte (sus claves no se versionan; rótalas o desactívalas después).

## Contenido por tenant

- 3 usuarios (admin, agent, read_only) y 3 propietarios con disponibilidad semanal y
  teléfonos adicionales (`contact_phones`), uno con aprobación de visitas.
- 15 propiedades (casa, apartamento, lote, oficina, local; venta y arriendo; activas,
  inactiva, vendida, arrendada; precios en COP; códigos `PROP-00001`…`PROP-00015`).
- 7 leads (uno por estado), 5 conversaciones con mensajes (una con el Empleado IA en pausa), contexto
  del Empleado IA, vistas de propiedades.
- 7 citas (una por estado, incluida `pending_approval` con token), 3 escalaciones
  (`ESC-00001`…`ESC-00003`, una con adjunto).
- Asistente configurable: v1 `seed` (la configuración anterior, como la migración 0282) y
  v2 publicada por el admin ("Visitas de 45 minutos"); el borrador es igual a la v2.
- Consumo de la IA: 3 turnos (2 de WhatsApp y 1 del chat de prueba, con la v2) en
  `ai_usage_turns`, sus totales del mes en `ai_usage_monthly` y del día por proveedor y modelo en
  `ai_usage_daily` (proveedor `gemini`).
- Automatizaciones (las 6), 2 contactos excluidos, canal Evolution desconectado,
  integración de correo deshabilitada, suscripción en prueba, documento RAG `ready` con
  2 fragmentos (sin embedding), notificaciones, cola de
  reintentos, logs del monitor, chat del dashboard del admin y auditoría.
- 5 autorizaciones de datos (`consents.ts`): "Me interesa" del primer lead en el portal,
  aviso del asistente al segundo por WhatsApp y aceptación de la cuenta de los 3 usuarios
  (IP del rango de documentación RFC 5737).
- Global: un número en `spam_numbers`.

`assets/`: 46 fotos reales en WebP (≈6 MB en total) de Unsplash (licencia libre para uso
comercial); autores y enlaces en `assets/CREDITOS.md`. `tools/optimizar-imagenes.mjs` es el
script de un solo uso que las convirtió (requiere `sharp`, devDependency). Las `hero-ciudad-*`
no se asignan a propiedades: son para pantallas públicas.
