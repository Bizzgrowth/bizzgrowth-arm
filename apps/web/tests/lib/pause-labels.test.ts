import { ASSISTANT_PAUSE_REASONS } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { BOT_PAUSE_REASON_LABELS, botPauseReasonLabel } from '@/lib/pause-labels'

describe('botPauseReasonLabel', () => {
  it('traduce códigos y respeta el texto libre', () => {
    expect(botPauseReasonLabel('manual')).toBe('Pausa manual')
    expect(botPauseReasonLabel('agent_reply')).toBe('Un asesor respondió la conversación')
    expect(botPauseReasonLabel('Lo atiende Ana')).toBe('Lo atiende Ana')
    expect(botPauseReasonLabel(null)).toBe('')
  })

  it('cada motivo del antiabuso tiene su texto', () => {
    for (const r of ASSISTANT_PAUSE_REASONS) expect(BOT_PAUSE_REASON_LABELS[r]).toBeTruthy()
    expect(botPauseReasonLabel('bot_detected')).toBe('Parece un bot ajeno (respuestas automáticas)')
  })
})
