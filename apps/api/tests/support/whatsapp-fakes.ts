import {
  fakeFetch,
  jsonResponse,
  type RecordedRequest,
  type TestApp,
} from '../../src/integrations/testing'

/*
 * Fixtures de Evolution API v2 y del Graph de Meta para las pruebas de bandejas. Evolution:
 * `/instance/create` devuelve el QR "QR1" y `/instance/connect` el vigente "QR2"; el estado es
 * `connecting` hasta que la prueba envía el webhook CONNECTION_UPDATE. Meta: un token que da acceso
 * a una WABA con un número (+57 300 111 0000) ya registrado en la Cloud API.
 */

export function fakeWhatsappHttp() {
  const metaToken = `EAAG${'t'.repeat(40)}`
  const metaWabaId = '3000000001'
  const metaPhoneNumberId = '4000000001'
  const display = '+57 300 111 0000'
  const http = fakeFetch(
    (r) =>
      r.url.endsWith('/instance/create') ? jsonResponse({ qrcode: { base64: 'QR1' } }, 201) : null,
    (r) =>
      r.url.includes('/instance/connectionState/')
        ? jsonResponse({ instance: { state: 'connecting' } })
        : null,
    (r) => (r.url.includes('/instance/connect/') ? jsonResponse({ base64: 'QR2' }) : null),
    (r) => (r.url.includes('/instance/logout/') ? jsonResponse({}) : null),
    (r) => (r.url.includes('/instance/delete/') ? jsonResponse({}) : null),
    (r) => (r.url.includes('/webhook/set/') ? jsonResponse({}) : null),
    (r) => (r.url.includes('/message/sendText/') ? jsonResponse({ key: { id: 'EVO-OUT' } }) : null),
    (r) => (r.url.includes('/chat/sendPresence/') ? jsonResponse({}) : null),
    (r) =>
      r.url.includes('graph.facebook.com') && r.url.includes('/debug_token?')
        ? jsonResponse({
            data: {
              is_valid: true,
              granular_scopes: [
                { scope: 'whatsapp_business_management', target_ids: [metaWabaId] },
              ],
            },
          })
        : null,
    (r) =>
      r.url.includes(`/${metaWabaId}/phone_numbers`)
        ? jsonResponse({
            data: [
              {
                id: metaPhoneNumberId,
                display_phone_number: display,
                verified_name: 'Inmobiliaria A',
                quality_rating: 'GREEN',
                platform_type: 'CLOUD_API',
              },
            ],
          })
        : null,
    (r) => (r.url.includes(`/${metaWabaId}?fields=name`) ? jsonResponse({ name: 'WABA A' }) : null),
    (r) =>
      r.url.includes(`/${metaPhoneNumberId}?fields=`)
        ? jsonResponse({
            display_phone_number: display,
            verified_name: 'Inmobiliaria A',
            quality_rating: 'GREEN',
            platform_type: 'CLOUD_API',
          })
        : null,
    (r) =>
      r.url.endsWith(`/${metaWabaId}/subscribed_apps`) ? jsonResponse({ success: true }) : null,
    (r) =>
      r.url.endsWith(`/${metaPhoneNumberId}/messages`)
        ? jsonResponse({ messages: [{ id: 'wamid.OUT' }] })
        : null,
  )

  /** Cabeceras del webhook que la API configuró en la ÚLTIMA creación de la instancia de esa vía. */
  function lastCreate(routeId: string): { token: string; secret: string } {
    const create = [...http.calls]
      .reverse()
      .find(
        (c: RecordedRequest) =>
          c.url.endsWith('/instance/create') &&
          String((c.json as { instanceName?: string }).instanceName).endsWith(routeId.slice(0, 8)),
      )
    const json = create?.json as {
      token: string
      webhook: { headers: Record<string, string> }
    }
    return { token: json?.token ?? '', secret: json?.webhook.headers['x-webhook-secret'] ?? '' }
  }

  return { ...http, lastCreate, metaToken, metaWabaId, metaPhoneNumberId }
}

export type FakeWhatsappHttp = ReturnType<typeof fakeWhatsappHttp>

/** POST del webhook de Evolution de una vía (sin `apikey` si `token` es vacío). */
export function evolutionWebhook(
  t: TestApp,
  routeId: string,
  hook: { token: string; secret: string },
  body: unknown,
) {
  return t.app.request(`/webhooks/whatsapp/evolution/${routeId}`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: {
      'x-webhook-secret': hook.secret,
      ...(hook.token ? { apikey: hook.token } : {}),
    },
  })
}
