/*
 * "Conectar con Facebook" (Embedded Signup de WhatsApp, CANALES-Y-BANDEJA.md §4.5). Solo se usa
 * si el servidor lo informa disponible (`overview.meta.embeddedSignup`, con META_APP_ID y
 * META_WA_CONFIG_ID). El SDK de Facebook se carga AQUÍ, al pulsar el botón (nunca en el bundle
 * del panel). Al activarlo, la CSP de la web debe permitir connect.facebook.net y
 * www.facebook.com (CSP_SCRIPT_SRC_EXTRA / CSP_FRAME_SRC / CSP_CONNECT_SRC_EXTRA).
 */

interface FbLoginResponse {
  authResponse?: { code?: string } | null
}

interface FbSdk {
  init: (opts: {
    appId: string
    autoLogAppEvents: boolean
    xfbml: boolean
    version: string
  }) => void
  login: (cb: (r: FbLoginResponse) => void, opts: Record<string, unknown>) => void
}

declare global {
  interface Window {
    FB?: FbSdk
    fbAsyncInit?: () => void
  }
}

const SDK_URL = 'https://connect.facebook.net/es_LA/sdk.js'
const GRAPH_VERSION = 'v23.0'

let loading: Promise<FbSdk> | null = null

function loadSdk(appId: string): Promise<FbSdk> {
  if (window.FB) return Promise.resolve(window.FB)
  loading ??= new Promise<FbSdk>((resolve, reject) => {
    window.fbAsyncInit = () => {
      if (!window.FB) return reject(new Error('No se pudo cargar Facebook'))
      window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version: GRAPH_VERSION })
      resolve(window.FB)
    }
    const script = document.createElement('script')
    script.src = SDK_URL
    script.async = true
    script.crossOrigin = 'anonymous'
    script.onerror = () => {
      loading = null
      reject(new Error('No se pudo cargar Facebook. Revisa tu conexión e intenta de nuevo.'))
    }
    document.body.appendChild(script)
  })
  return loading
}

export interface EmbeddedSignupResult {
  code: string
  wabaId: string
  phoneNumberId: string
}

/** Abre el flujo de Meta; resuelve con el código y la cuenta/número que eligió el usuario. */
export async function runEmbeddedSignup(appId: string, configId: string) {
  const fb = await loadSdk(appId)
  return new Promise<EmbeddedSignupResult>((resolve, reject) => {
    let session: { wabaId: string; phoneNumberId: string } | null = null
    const onMessage = (event: MessageEvent) => {
      if (!/^https:\/\/(www|web)\.facebook\.com$/.test(event.origin)) return
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data
        if (data?.type !== 'WA_EMBEDDED_SIGNUP') return
        if (data.event === 'FINISH' && data.data?.waba_id && data.data?.phone_number_id) {
          session = {
            wabaId: String(data.data.waba_id),
            phoneNumberId: String(data.data.phone_number_id),
          }
        }
      } catch {
        // Mensajes de otros widgets de Facebook: se ignoran.
      }
    }
    window.addEventListener('message', onMessage)
    fb.login(
      (r) => {
        window.removeEventListener('message', onMessage)
        const code = r.authResponse?.code
        if (code && session) resolve({ code, ...session })
        else reject(new Error('No se completó la conexión con Facebook.'))
      },
      {
        config_id: configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {}, sessionInfoVersion: '3' },
      },
    )
  })
}
