import { WHATSAPP_TEMPLATE_NAMES, type WhatsappChannel } from '@inmobiliaria/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { TwilioTemplatesDialog } from '../../../../src/features/settings/components/twilio-templates-dialog'
import { renderWithSession, stubApi } from '../test-helpers'

const NOW = '2026-11-07T15:00:00.000Z'
const channel: WhatsappChannel = {
  id: 'c1d2e3f4-1111-4222-8333-444455556666',
  provider: 'twilio',
  name: 'Twilio',
  isDefault: false,
  status: 'connected',
  phoneNumber: '+14155238886',
  connectedAt: NOW,
  externalId: '+14155238886',
  lastError: null,
  hasCredentials: true,
  webhookUrl: 'https://api.test/webhooks/whatsapp/twilio/c1d2e3f4-1111-4222-8333-444455556666',
  providerConfigured: true,
  createdAt: NOW,
  updatedAt: NOW,
}
const SID = `HX${'ab'.repeat(16)}`

describe('Plantillas de Twilio (Content SID)', () => {
  it('valida el formato y guarda solo los SID escritos', async () => {
    const { calls } = stubApi({
      [`GET /v1/whatsapp/channels/${channel.id}/templates`]: () => ({
        body: {
          provider: 'twilio',
          supportsContentSids: true,
          templates: WHATSAPP_TEMPLATE_NAMES.map((name) => ({ name, contentSid: null })),
        },
      }),
      [`PUT /v1/whatsapp/channels/${channel.id}/templates`]: () => ({
        body: {
          provider: 'twilio',
          supportsContentSids: true,
          templates: WHATSAPP_TEMPLATE_NAMES.map((name) => ({
            name,
            contentSid: name === 'cita_agendada' ? SID : null,
          })),
        },
      }),
    })
    const onClose = vi.fn()
    renderWithSession(<TwilioTemplatesDialog channel={channel} onClose={onClose} />)
    const input = await screen.findByLabelText('Cita agendada')
    await userEvent.type(input, 'HX123')
    expect(await screen.findByText(/Debe empezar por HX/)).toBeTruthy()
    expect(
      (screen.getByRole('button', { name: 'Guardar plantillas' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    await userEvent.clear(input)
    await userEvent.type(input, SID)
    await userEvent.click(screen.getByRole('button', { name: 'Guardar plantillas' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const put = calls.find((c) => c.method === 'PUT')
    expect(put?.body).toMatchObject({ contentSids: { cita_agendada: SID, cita_cancelada: null } })
  })
})
