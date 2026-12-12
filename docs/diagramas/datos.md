# Modelo de datos (tablas principales)

Toda tabla de negocio lleva `tenant_id` y RLS forzada (`apply_tenant_rls`): la API abre cada transacción
con el negocio fijado y PostgreSQL filtra el resto, así que un negocio nunca ve filas de otro. El diagrama
muestra las relaciones, no las columnas; el esquema completo (más las tablas de Better Auth en `auth`) está en
`apps/api/src/db/schema/` y las migraciones en `apps/api/src/db/migrations/`.

```mermaid
erDiagram
  tenants ||--o{ users : "equipo"
  tenants ||--o{ whatsapp_channels : "líneas"
  tenants ||--o{ owners : "propietarios"
  tenants ||--o{ properties : "catálogo"
  tenants ||--o{ leads : "clientes"
  tenants ||--o{ documents : "conocimiento"
  tenants ||--o{ assistant_configs : "Empleado IA"
  tenants ||--o{ copilot_members : "copiloto"
  tenants ||--o{ ai_alert_targets : "destinos de avisos"
  tenants ||--o{ audit_log : "auditoría"
  tenants ||--o{ outbox_events : "eventos"

  owners ||--o{ properties : "es dueño de"
  properties ||--o{ property_media : "fotos y videos por URL"
  users ||--o{ advisor_availability : "horario"

  leads ||--o{ conversations : "chats"
  conversations ||--o{ messages : "mensajes"
  conversations ||--o{ assistant_turn_traces : "traza de cada turno"
  whatsapp_channels ||--o{ whatsapp_groups : "grupos"
  whatsapp_groups ||--o{ conversations : "chat del grupo"
  leads ||--o| lead_memory : "memoria"
  leads ||--o{ consent_records : "autorización de datos"

  leads ||--o{ appointments : "citas"
  properties ||--o{ appointments : "visitas"
  users ||--o{ appointments : "asesor"
  leads ||--o{ escalations : "escalaciones"
  conversations ||--o{ escalations : "origen"

  documents ||--o{ document_chunks : "fragmentos vector 1536"
  assistant_configs ||--o{ assistant_config_versions : "borrador y publicadas"

  users ||--o| copilot_members : "vinculado a"
  copilot_members ||--o{ copilot_pairing_codes : "códigos"
  copilot_members ||--o{ copilot_messages : "hilo"
  copilot_members ||--o{ copilot_actions : "propuestas"
```

| Grupo | Tablas | Nota |
|---|---|---|
| Negocio y equipo | `tenants`, `users`, `api_keys`, `integration_settings` | `auth.*` es de Better Auth |
| Catálogo | `properties`, `property_media`, `owners`, `owner_availability` | Solo `active` y `reserved` son públicos |
| Clientes | `leads`, `lead_memory`, `lead_notes`, `lead_close_suggestions`, `consent_records` | Teléfono único por negocio |
| Mensajería | `conversations`, `messages`, `whatsapp_numbers`, `whatsapp_channels`, `whatsapp_groups`, `inbound_dedup`, `pending_messages` | Medios en almacenamiento privado |
| Agenda | `appointments`, `advisor_availability`, `advisor_blocks`, `visit_schedules`, `agenda_special_dates`, `escalations` | Sin choques por restricción `EXCLUDE` |
| Empleado IA | `assistant_configs`, `assistant_config_versions`, `assistant_turn_traces`, `documents`, `document_chunks`, `message_formats` | pgvector |
| Copiloto | `copilot_members`, `copilot_pairing_codes`, `copilot_messages`, `copilot_media`, `copilot_actions`, `copilot_turn_traces` | Retención con purga |
| IA y avisos | `ai_providers`, `ai_routing`, `ai_usage_*`, `ai_alert_targets`, `ai_failure_incidents`, `platform_infra_alerts` | Claves cifradas |
| Operación | `outbox_events`, `audit_log`, `audit_chain_heads`, `monitor_process_logs`, `rate_limit_buckets` | Auditoría encadenada, solo agregar |

Roles de base de datos: `inmo_owner` (migraciones), `app_user` (API, con RLS), `app_admin` (trabajos
internos, sin RLS), `app_media` (solo multimedia), `app_report` y `app_public` (lectura del catálogo).
Detalle: [BASE-DE-DATOS](../arquitectura/BASE-DE-DATOS.md).
