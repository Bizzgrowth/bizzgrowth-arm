/**
 * Instagram Direct y Facebook Messenger (plataforma de mensajería de Meta): proveedor común
 * (`provider.ts`, interfaz `MessagingProvider`) y parser del webhook (`webhook.ts`). La firma
 * `X-Hub-Signature-256` es la misma de WhatsApp Cloud API (`verifyMetaSignature`).
 * Ver docs/arquitectura/INTEGRACIONES.md §15.
 */
export * from './provider'
export * from './webhook'
