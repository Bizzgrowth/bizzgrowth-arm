import type { CaptchaProvider } from '@inmobiliaria/contracts'
import { useEffect, useRef } from 'react'

/**
 * Reto anti-bots (Cloudflare Turnstile o hCaptcha) de la solicitud «Publica con nosotros». Se
 * monta si la API lo tiene configurado (`GET /api/auth/config`); el script del proveedor se carga
 * en ese momento (la CSP de producción lo permite con CSP_SCRIPT_SRC_EXTRA / CSP_FRAME_SRC). El
 * token es de un solo uso y lo verifica la API: sin él no se puede enviar.
 */
interface WidgetApi {
  render(el: HTMLElement, opts: Record<string, unknown>): string | number
  remove?(id: string | number): void
  reset?(id?: string | number): void
}

declare global {
  interface Window {
    turnstile?: WidgetApi
    hcaptcha?: WidgetApi
  }
}

const SCRIPTS: Record<CaptchaProvider, string> = {
  turnstile: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
  hcaptcha: 'https://js.hcaptcha.com/1/api.js?render=explicit&recaptchacompat=off',
}

function loadScript(src: string): Promise<void> {
  const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`)
  if (existing?.dataset.loaded) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const script = existing ?? document.createElement('script')
    script.addEventListener('load', () => {
      script.dataset.loaded = '1'
      resolve()
    })
    script.addEventListener('error', () => reject(new Error('No se pudo cargar el reto')))
    if (!existing) {
      script.src = src
      script.async = true
      document.head.appendChild(script)
    }
  })
}

export function CaptchaWidget({
  provider,
  siteKey,
  onToken,
  action,
  resetKey = 0,
  className,
}: {
  provider: CaptchaProvider
  siteKey: string
  onToken: (token: string | null) => void
  /** Turnstile: el token solo vale para este formulario (la API compara la acción). */
  action?: string
  /** Al cambiar, se pide un reto nuevo (un token sirve UNA vez: tras un envío fallido caduca). */
  resetKey?: number
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const widgetId = useRef<string | number | undefined>(undefined)
  const tokenRef = useRef(onToken)
  tokenRef.current = onToken

  useEffect(() => {
    let cancelled = false
    loadScript(SCRIPTS[provider])
      .then(() => {
        const api = provider === 'turnstile' ? window.turnstile : window.hcaptcha
        if (cancelled || !api || !ref.current) return
        widgetId.current = api.render(ref.current, {
          sitekey: siteKey,
          language: 'es',
          // Mismo tema que la página (clara salvo que la persona elija «Oscuro»).
          theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
          // Turnstile: ocupa el ancho del formulario (mínimo 300 px, cabe a 390 px de pantalla).
          ...(provider === 'turnstile' ? { size: 'flexible', ...(action ? { action } : {}) } : {}),
          callback: (token: string) => tokenRef.current(token),
          'expired-callback': () => tokenRef.current(null),
          'error-callback': () => tokenRef.current(null),
        })
      })
      .catch(() => tokenRef.current(null))
    return () => {
      cancelled = true
      const api = provider === 'turnstile' ? window.turnstile : window.hcaptcha
      if (widgetId.current !== undefined) api?.remove?.(widgetId.current)
      widgetId.current = undefined
    }
  }, [provider, siteKey, action])

  useEffect(() => {
    if (resetKey === 0 || widgetId.current === undefined) return
    const api = provider === 'turnstile' ? window.turnstile : window.hcaptcha
    tokenRef.current(null)
    api?.reset?.(widgetId.current)
  }, [resetKey, provider])

  return <div ref={ref} className={className ?? 'min-h-[65px] w-full max-w-md'} />
}
