# integrations

Adaptadores a servicios externos, uno por carpeta: `whatsapp/` (interfaz `WhatsAppProvider` +
`evolution`, `meta`, `twilio`, plantillas y fábrica por canal), `ai/` (cliente del servicio de IA),
`wasi/`, `notion/`, `email/`, `storage/`. `runtime.ts` agrupa lo inyectable (fetch, reloj, IA,
proveedores, cola). `testing.ts` = dobles de prueba (solo pruebas). Cada integración se activa
solo si tiene credenciales; si faltan se reporta "no configurada" sin romper la app.
Wasi y Notion solo traen el cliente; la sincronización de propiedades (qué se publica, cuándo
y con qué estado) vive en `modules/external-sync` . Ver `docs/arquitectura/INTEGRACIONES.md`.
`voice/` = agente de voz de las llamadas de WhatsApp al copiloto (interfaz `VoiceAgentProvider`,
ElevenLabs y un falso para pruebas); la lógica vive en `modules/copilot-voice`.

