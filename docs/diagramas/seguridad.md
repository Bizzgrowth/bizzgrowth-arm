# Seguridad · capas y permisos

Cada petición atraviesa varias capas independientes: si una falla, la siguiente sigue protegiendo.
La regla central es la paridad: lo que un rol no puede ver no se muestra en el panel ni lo devuelve la
API, el copiloto, la voz o una API key; un recurso de otro negocio responde el mismo 404 que uno
inexistente. Fuente única: `packages/contracts/src/permissions.ts` y `route-policies.ts` (si una ruta
no declara su permiso, la API no arranca).

## Capas

```mermaid
flowchart TD
  net["Internet"] --> tr["Proxy de borde: TLS"]
  tr --> caddy["Caddy: único servicio expuesto<br/>CSP, cabeceras, IP real, media pública en lista blanca"]
  caddy --> mw["Middlewares de la API<br/>límite de uso (Redis o PostgreSQL) · origen CSRF ·<br/>tamaño del cuerpo · log con request-id"]
  mw --> auth{"¿Quién es?"}
  auth -- "sesión" --> ba["Better Auth: argon2id, 2FA TOTP,<br/>bloqueo por intentos, reto anti-bots"]
  auth -- "API key" --> ak["Clave con alcance read o write<br/>solo operaciones públicas"]
  auth -- "servicio ai" --> m2m["Token interno + turn_token firmado<br/>solo /internal/bot/* de la lista blanca"]
  auth -- "webhook" --> fir["Firma del proveedor<br/>Meta · Evolution · Twilio"]
  ba --> az["Autorización por ruta<br/>route-policies: 404 si no lo ve, 403 si no puede"]
  ak --> az
  m2m --> zod
  fir --> zod
  az --> zod["Validación Zod de entrada"]
  zod --> svc["Servicio en scope.db.run<br/>transacción con el negocio fijado"]
  svc --> rls[("PostgreSQL: RLS forzada por tenant_id<br/>roles separados")]
  svc --> red["Redacción de campos por rol<br/>teléfonos y correos enmascarados"]
  svc --> aud[("Auditoría encadenada, solo agregar<br/>quién, antes, después y canal")]
```

| Capa extra | Qué protege | Dónde |
|---|---|---|
| IA | Instrucciones maliciosas, fuga del prompt, datos de otros, fuera de rol | `apps/ai/agent/{injection,leak_guard,filters}.py`, `messaging/output-filter.ts` |
| Red | Base, IA, `stt` y `media` sin salida a Internet; Caddy no ve la base | redes `privada`, `frontend`, `salida` en `compose.yaml` |
| Secretos | Nunca en variables visibles: archivos montados en `/run/secrets` | [SECRETOS](../seguridad/SECRETOS.md) |
| Archivos | `media` abre lo no confiable con su propio rol de base y sin secretos | `media-worker`, rol `app_media` |
| Datos personales | Autorización (Ley 1581), aviso de privacidad, retención de audios | `consents`, `data-rights`, `audio-retention.ts` |
| Respaldos | Diario verificado + copia externa cifrada | [RESPALDOS](../seguridad/RESPALDOS.md) |

## Matriz de permisos por rol (resumen)

`●` hace todo · `◐` lee y escribe, sin borrar ni administrar · `○` solo lectura · `—` no lo ve (404).

| Recurso | Administrador | Asesor | Solo lectura |
|---|:-:|:-:|:-:|
| Dashboard y chat IA | ● | ● | ● |
| Propiedades y multimedia | ● | ◐ | ○ |
| Propietarios | ● | ◐ | ○ |
| Leads | ● | ◐ (exporta el listado) | ○ (contactos enmascarados) |
| Conversaciones / Bandeja | ● (incluye moderar) | ◐ | ○ |
| Escalaciones | ● | ● | ○ |
| Citas | ● | ◐ | ○ |
| Documentos del Empleado IA | ● | ◐ | — |
| Contactos excluidos | ● | ◐ | — |
| Importación masiva | ● | ● | — |
| Equipo | ● | ○ | ○ |
| Configuración del negocio | ● | ○ | — |
| Canales de mensajería | ● | ○ | ○ |
| Empleado IA (configuración), copiloto | ● | — | — |
| Facturación, automatizaciones, API keys, integraciones | ● | — | — |
| Auditoría y monitor | ● | — | — |

Otros actores: API key `read` actúa como solo lectura y `write` como asesor, nunca como administrador;
el servicio de IA solo usa la pasarela `/internal/bot/*`; el público solo ve el catálogo activo
(`active` y `reserved`). En el copiloto, cada persona tiene nivel «consultar» y/o «cambiar» y además
hereda el rol real del usuario vinculado. Tablas completas por ruta: [PERMISOS](../seguridad/PERMISOS.md) ·
controles ISO 27001 / ASVS: [CONTROLES](../seguridad/CONTROLES.md).
