# Importación masiva

> **En corto:** carga masiva de propiedades, propietarios y leads desde CSV o Excel, en segundo plano y con los mismos permisos que crearlos a mano.
> **Diagrama:** [datos](../diagramas/datos.md)

Carga de **propiedades, propietarios y leads** desde un archivo **CSV o Excel (.xlsx)**.

| Pieza | Dónde |
|---|---|
| Contratos (Zod), campos y sinónimos | `packages/contracts/src/imports.ts`, `import-fields*.ts` |
| Permiso | `imports:manage` (`permissions.ts`), rutas en `route-policies.ts` |
| API | `apps/api/src/modules/imports/` (`routes`, `service`, `job`, `plan`, `rows*`, `write-*`, `table/`) |
| Base | migraciones `0240_importacion_masiva` y `0241_importacion_masiva_security` (RLS) |
| Web | `apps/web/src/features/imports/`, ruta `/imports?entity=…&id=…` |

## 1. Flujo

```mermaid
sequenceDiagram
  participant U as Usuario (admin/asesor)
  participant W as Web (asistente)
  participant A as API /v1/imports
  participant DB as PostgreSQL (RLS)
  participant J as Trabajo data-import
  U->>W: Archivo (o plantilla)
  W->>A: POST /v1/imports (multipart)
  A->>DB: data_imports (uploaded) + data_import_files
  A-->>W: encabezados, muestra, mapeo automático
  W->>A: POST /:id/preview {mapping}
  A-->>W: errores y conteos
  U->>W: Duplicados (omitir/actualizar) + declaración (leads)
  W->>A: POST /:id/confirm
  A->>DB: status=queued + audit + outbox import.requested (misma transacción)
  DB->>J: encola data-import (singletonKey = id)
  loop cada 500 filas, una transacción RLS
    J->>DB: filas + rechazados + progreso + audit + 1 evento agrupado
  end
  W->>A: GET /:id cada 1,5 s → resultado + CSV de rechazados
```

1. **Subir:** se valida el permiso de la entidad ANTES de leer el archivo, y luego tamaño, tipo **por contenido** y límites; se guardan encabezados, 5 filas de muestra y el **mapeo automático** (encabezados en español con sinónimos: "Precio"/"Valor", "Canon", "Barrio"/"Zona", "Celular"/"WhatsApp"…; primero coincidencias exactas, cada columna se usa una vez).
2. **Vista previa:** valida TODAS las filas con los **mismos contratos del alta manual** (`propertyCreateSchema`, `ownerCreateSchema`, `leadCreateSchema`) más las reglas del formulario (venta → precio > 0; arriendo → canon > 0; presupuesto mínimo ≤ máximo); devuelve hasta 200 errores, duplicados, excluidos y obligatorios sin columna. El plan es el MISMO código que usa el trabajo (`plan.ts`).
3. **Confirmar:** `duplicateMode` (`skip` por defecto, `update`) y, para leads, la declaración de autorización. Pasa a `queued` y deja `import.requested` en el outbox en la MISMA transacción.
4. **Trabajo:** lotes de 500 filas, cada uno en UNA transacción `withTenant` con el rol ACTUAL de quien confirmó; cancelable (`POST /:id/cancel`, termina el lote en curso).
5. **Resultado:** creados, actualizados, omitidos y rechazados; `GET /:id/rejections` descarga un CSV con fila, motivo y valores originales.

## 2. Formatos, límites y seguridad del archivo

- **Tipo por contenido**, nunca por extensión (`table/index.ts`): firma zip → .xlsx; .xls antiguo, PDF, imágenes, comprimidos, ejecutables o bytes nulos → 415; lo demás se lee como CSV.
- **CSV:** UTF-8 (con o sin BOM), UTF-16 con BOM o Windows-1252; separador `,`, `;` o tabulador; comillas RFC 4180. **Excel:** `read-excel-file`, solo la PRIMERA hoja; **nunca se evalúan fórmulas**; más de 5.000 entradas o 200 MB declarados de XML → rechazado.
- **Límites:** 10 MB por archivo (413), 20.000 filas y 100 columnas (400), 30 subidas por usuario y hora (429).
- **CSV descargables** (rechazados y plantilla): BOM UTF-8, separador `;`, y toda celda que empiece por `=`, `+`, `-`, `@`, tabulador o retorno lleva un apóstrofo delante (`neutralizeFormula`); `Cache-Control: no-store`.
- **El archivo original** (`data_import_files`, bytea) se borra al terminar, fallar o cancelar; los borradores sin confirmar se cancelan a las 24 h.

## 3. Duplicados

| Entidad | Se reconoce por |
|---|---|
| Propiedades | `propertyCode` (`PROP-n`) si la fila lo trae; si no, **título + dirección + ciudad** normalizados (sin código ni dirección no hay deduplicación) |
| Propietarios | celular (E.164) |
| Leads | celular (E.164) o correo (sin mayúsculas); si apuntan a leads distintos, manda el celular |

La segunda aparición dentro del archivo se rechaza. Con `skip` los existentes se cuentan como **omitidos**; con `update` se actualizan **solo los campos que trae la fila** (los vacíos no borran nada), con las mismas reglas de editar (moderación incluida).

## 4. Leads y Ley 1581

- La confirmación exige la **misma declaración del alta manual**; sin ella, 400 y no se importa nada. Se guarda (`consent_version`, `declared_by`, `declared_at`, `declared_ip`) y **cada lead creado o actualizado** recibe evidencia en `consent_records` (`purpose = manual_entry`, canal `import`, versión y SHA-256 del texto, usuario, fecha e IP).
- **Contactos excluidos** (`excluded_contacts`) **no se reimportan**: la fila se rechaza y NO se guardan sus valores en `data_import_rejections`.
- Los leads importados no disparan `lead.created` (ni webhooks ni avisos) ni cuentan para el límite mensual de leads (`PLAN_LIMITS_ENABLED`).

## 5. Efectos secundarios controlados

Para no dejar miles de eventos y trabajos por fila: las escrituras del lote **no** llaman `requestExternalSync`, `enqueueAiReview`, `publishEvent` ni `emitDomainEvent` por fila. Cada lote deja **UN** evento de outbox interno, `import.batch_committed` (`{ importId, entity, created[], updated[], offset }`, ≤ 500 ids), en la misma transacción. Su manejador (`imports/followups.ts`) encola, fuera de la transacción, la **sincronización externa** solo si `external_sync_wanted(tenant)` y la **revisión del texto con IA** solo si está disponible, ambas **escalonadas** (5 cada 2 s según `offset`). Propietarios: crear no sincroniza; solo los actualizados. Sin eventos en tiempo real por fila; una propiedad actualizada que sale de `active` sí emite `property.deactivated`.

## 6. Moderación

Las propiedades importadas pasan por **el mismo flujo de moderación** que editar: reglas de texto al guardar (obsceno → la fila se rechaza; dudoso o cifra absurda → se publica con una ALERTA) y la revisión con IA llega escalonada (§5) y solo deja alertas.

## 7. Trabajo en segundo plano

- Cola pg-boss `data-import` (`JOB_NAMES.dataImport`): un trabajo por importación (`singletonKey` = id), expiración 1 h, 2 reintentos. Sin `JOBS_ENABLED`, la cola en memoria lo ejecuta en el mismo proceso.
- **Exactamente una vez por lote:** cada lote bloquea la fila de la importación (`FOR UPDATE`) y solo avanza si `processed_rows` es el esperado; un reintento continúa donde quedó. Al empezar se relee el rol de quien confirmó: si ya no puede importar esa entidad, falla sin escribir más.
- Error inesperado → `failed` con mensaje genérico ("Lo ya importado se conserva"). Un `queued`/`processing` sin avances en 2 h se libera al confirmar otra. **Una sola importación en curso por inmobiliaria** (`idx_data_imports_one_active`): la segunda → 409.

## 8. Datos, RLS y auditoría

`data_imports`, `data_import_files` y `data_import_rejections`: las leen y escriben admin y asesor; solo lectura, `app_report` y `app_public` no ven nada. Los rechazos se purgan a los 30 días y un trigger exige que archivo y rechazos sean del MISMO tenant. Auditoría: `import.uploaded`, `import.confirmed`, `import.batch_processed`, `import.completed|failed|cancelled`.

## 9. Permisos (paridad)

`imports:manage` para **admin y asesor** (más `<entidad>:write`). Solo lectura no ve la función (404 en la API, sin botón ni ruta); las API keys no la tienen. Matriz en `docs/seguridad/PERMISOS.md`.

## 10. Plantillas
`GET /v1/imports/templates/:entity?format=csv|xlsx`: encabezados en español, una fila de ejemplo y, en .xlsx, una hoja "Instrucciones" con cada columna.

## 11. Reglas adicionales y alcance

- Celular del propietario en una propiedad: enlaza un propietario YA registrado; si no existe, la fila se rechaza. Asesor de un lead por su correo: debe ser administrador o asesor activo.
- **Fuera de alcance:** fotos y videos (se suben después en la ficha), documento de identidad y disponibilidad horaria de propietarios.
