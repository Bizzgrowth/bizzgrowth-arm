# Documentación

`docs/` explica cómo es y cómo funciona Bizzgrowth ARM. Para instalar y desplegar, ve al [README](../README.md);
para contribuir, a [CONTRIBUTING](../CONTRIBUTING.md). Empieza por los diagramas.

| Carpeta | Contenido |
|---|---|
| [`diagramas/`](diagramas/) | Arquitectura, flujos del Empleado IA y del Copiloto, procesos, secuencias, estados, datos y seguridad (Mermaid) |
| `arquitectura/` | Cómo está construido (tabla siguiente) |
| `seguridad/` | Permisos, controles, secretos, respaldos y alertas |
| `proceso/` | Reglas de negocio, pruebas y calidad de la IA |
| [`api/ai-service.md`](api/ai-service.md) | Contrato del servicio de IA y de la pasarela `/internal/bot/*` |
| [`diseno/MARCA.md`](diseno/MARCA.md) · [`datos-demo/VIDEOS.md`](datos-demo/VIDEOS.md) | Marca y videos de ejemplo |

## Arquitectura

| Documento | Para qué |
|---|---|
| [ESTRUCTURA](arquitectura/ESTRUCTURA.md) | Monorepo, servicios, puertos y comandos |
| [API](arquitectura/API.md) | Convenciones, cómo agregar un módulo, endpoints y API pública |
| [FRONTEND](arquitectura/FRONTEND.md) | SPA, sistema de diseño, portal público y mapas |
| [BASE-DE-DATOS](arquitectura/BASE-DE-DATOS.md) | Roles, RLS, migraciones y triggers |
| [INTEGRACIONES](arquitectura/INTEGRACIONES.md) | Canales, pipeline de mensajes, jobs y outbox |
| [CANALES-Y-BANDEJA](arquitectura/CANALES-Y-BANDEJA.md) | Líneas por QR (Evolution) y Meta, Bandeja, grupos e identidad del contacto |
| [ASISTENTE-CONFIGURABLE](arquitectura/ASISTENTE-CONFIGURABLE.md) | Nodos editables del Empleado IA, agenda, avisos y spam |
| [IA-PROVEEDORES](arquitectura/IA-PROVEEDORES.md) | Proveedores de IA, cadena de respaldo, gasto y avisos de falla |
| [COPILOTO](arquitectura/COPILOTO.md) · [REGLAS](arquitectura/COPILOTO-REGLAS.md) · [LLAMADAS](arquitectura/COPILOTO-LLAMADAS.md) | Copiloto del equipo |
| [AVISOS-AL-EQUIPO](arquitectura/AVISOS-AL-EQUIPO.md) | Resumen diario, demanda insatisfecha y cliente caliente |
| [RECORDATORIOS-MATRIZ](arquitectura/RECORDATORIOS-MATRIZ.md) | Recordatorios de citas |
| [IMPORTACION](arquitectura/IMPORTACION.md) | Carga masiva CSV/Excel |
| [MULTIMEDIA](arquitectura/MULTIMEDIA.md) | Subida reanudable, servicio `media`, moderación y transcripción |
| [MAPA-PROPIO](arquitectura/MAPA-PROPIO.md) | Teselas y búsqueda propias |
| [VARIABLES](arquitectura/VARIABLES.md) | Variables de entorno por servicio |
| [ESCALA](arquitectura/ESCALA.md) | Dimensionamiento, PostgreSQL, Redis y cómo medir |
| [QA](arquitectura/QA.md) | Conformidad de contratos y pruebas E2E |

## Seguridad y proceso

| Documento | Para qué |
|---|---|
| [PERMISOS](seguridad/PERMISOS.md) | Matriz por recurso, ruta y actor (tablas generadas) |
| [CONTROLES](seguridad/CONTROLES.md) | Controles ISO 27001 / OWASP ASVS con su evidencia |
| [SECRETOS](seguridad/SECRETOS.md) · [ROTACION](seguridad/ROTACION.md) | Secretos como archivos de Docker y su rotación |
| [RESPALDOS](seguridad/RESPALDOS.md) · [RESPALDO-EXTERNO](seguridad/RESPALDO-EXTERNO.md) | Respaldo diario, copia externa cifrada y restauración |
| [ALERTAS-SERVIDOR](seguridad/ALERTAS-SERVIDOR.md) | Avisos de infraestructura |
| [PROCESO](proceso/PROCESO.md) | Reglas de negocio vigentes |
| [PRUEBAS](proceso/PRUEBAS.md) | Cómo correr las pruebas |
| [QA-EMPLEADO-IA](proceso/QA-EMPLEADO-IA.md) | Banco de escenarios con IA real |
