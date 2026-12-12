import { describe, expect, it } from 'vitest'
import {
  attachmentKindOf,
  firstLinkOf,
  INBOX_MEDIA_SETTINGS_DEFAULTS,
  MESSAGING_CAPABILITIES,
  MESSAGING_FEATURES,
  MESSAGING_PROVIDERS,
  messagePreviewOf,
  providerAllows,
  tenantSettingsSchema,
  withinWindow,
} from '../src'

/*
 * matriz de capacidades por vía (fuente única de API y web) y utilidades de la Bandeja.
 */

describe('capacidades por vía', () => {
  it('cubre todos los proveedores y funciones; lo no permitido trae su explicación en español', () => {
    for (const p of MESSAGING_PROVIDERS) {
      for (const f of MESSAGING_FEATURES) {
        const v = MESSAGING_CAPABILITIES[p].features[f]
        expect(v === true || (typeof v === 'string' && v.length > 10)).toBe(true)
      }
    }
  })

  it('verificado en la documentación: Meta no edita ni elimina para todos; Evolution sí', () => {
    expect(providerAllows('meta', 'edit')).toMatch(/Meta/)
    expect(providerAllows('meta', 'deleteForEveryone')).toMatch(/Meta/)
    expect(providerAllows('meta', 'react')).toBe(true)
    expect(providerAllows('evolution', 'edit')).toBe(true)
    expect(providerAllows('evolution', 'deleteForEveryone')).toBe(true)
    expect(providerAllows('instagram', 'edit')).toMatch(/Instagram/)
    expect(providerAllows('twilio', 'react')).toMatch(/Twilio/)
    expect(providerAllows(null, 'image')).toMatch(/vía/)
    expect(MESSAGING_CAPABILITIES.meta.maxBytes.image).toBe(5 * 1024 * 1024)
    expect(MESSAGING_CAPABILITIES.meta.maxBytes.document).toBe(100 * 1024 * 1024)
  })

  it('plazos de WhatsApp: editar 15 min', () => {
    const sent = new Date('2026-11-28T10:00:00Z')
    expect(withinWindow(15, sent, new Date('2026-11-28T10:14:00Z'))).toBe(true)
    expect(withinWindow(15, sent, new Date('2026-11-28T10:16:00Z'))).toBe(false)
    expect(withinWindow(null, sent, new Date('2030-01-01T00:00:00Z'))).toBe(true)
  })
})

describe('utilidades de la Bandeja', () => {
  it('SVG nunca es imagen (se trata como documento)', () => {
    expect(attachmentKindOf('image/svg+xml')).toBe('document')
    expect(attachmentKindOf('image/heic')).toBe('image')
    expect(attachmentKindOf('audio/ogg; codecs=opus')).toBe('audio')
    expect(attachmentKindOf('application/vnd.ms-excel')).toBe('document')
  })

  it('primer enlace y vista previa del texto por tipo', () => {
    expect(firstLinkOf('Mira https://gyg.example/p/1. ¿Te gusta?')).toBe('https://gyg.example/p/1')
    expect(firstLinkOf('sin enlaces')).toBeNull()
    expect(messagePreviewOf({ kind: 'voice', content: 'transcripción' })).toBe('🎤 Nota de voz')
    expect(
      messagePreviewOf({ kind: 'document', content: '', media: { caption: null, name: 'a.pdf' } }),
    ).toBe('📄 a.pdf')
    expect(
      messagePreviewOf({ kind: 'text', content: 'x', deletedAt: '2026-11-28T00:00:00Z' }),
    ).toBe('Mensaje eliminado')
  })

  it('Configuración › Bandeja: valores por defecto en la configuración de la inmobiliaria', () => {
    expect(tenantSettingsSchema.parse({}).inbox).toEqual(INBOX_MEDIA_SETTINGS_DEFAULTS)
    expect(INBOX_MEDIA_SETTINGS_DEFAULTS).toEqual({
      max_attachment_mb: 16,
      auto_load_images: true,
      delete_for_everyone: 'author_and_admins',
      max_recording_minutes: 15,
      // lo eliminado lo ve todo el equipo; ocultar, todo el equipo.
      deleted_content_visibility: 'team',
      hide_for_me: 'team',
      share_typing: true,
      assistant_typing: true,
      // el Empleado IA atiende lo pendiente al devolverle el chat si tiene menos de 24 h.
      assistant_resume_max_hours: 24,
      stale_conversation_hours: 24,
      // lo que el Empleado IA procesa de los adjuntos de los clientes.
      ai_media_understanding: true,
      ai_media_max_mb: 16,
      ai_audio_max_minutes: 5,
      ai_document_max_pages: 10,
      show_transcripts: true,
      // la transcripción propia (gratis) primero; si falla, los proveedores de IA.
      ai_transcription_provider: 'own',
      // los grupos de WhatsApp se ven en la Bandeja (X5).
      show_groups: true,
      // la sugerencia automática al tomar un chat gasta: apagada (queda el botón).
      ai_reply_suggest_on_take: false,
      ai_reply_suggest_daily_limit: 200,
      // notas de voz largas (≥ 60 s): del equipo al copiloto sí; de clientes, apagado (gasta).
      voice_summary_min_seconds: 60,
      voice_summary_team: true,
      voice_summary_clients: false,
    })
  })
})
