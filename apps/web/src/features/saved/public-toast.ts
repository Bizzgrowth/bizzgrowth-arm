/*
 * Aviso breve de las páginas públicas ("Guardado", "Enlace copiado"…). Sin React ni sonner:
 * la entrada pública no monta un `<Toaster>` (sonner son ~10 KB que el portal no necesita para una
 * frase). Un solo elemento `role="status"` reutilizado: los lectores de pantalla lo anuncian.
 * Con barra de contacto fija (ficha en móvil, `body.with-contact-bar`) sube por encima de ella.
 */

const VISIBLE_MS = 2600
const VISIBLE_WITH_ACTION_MS = 5000

let host: HTMLDivElement | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let latest: HTMLElement | null = null

/** El contenedor (creado la primera vez; `fresh` = recién insertado en el documento). */
function ensureHost(): { el: HTMLDivElement; fresh: boolean } {
  if (host?.isConnected) return { el: host, fresh: false }
  host = document.createElement('div')
  host.setAttribute('role', 'status')
  host.setAttribute('aria-live', 'polite')
  host.dataset.publicToast = ''
  host.className =
    'pointer-events-none fixed inset-x-0 bottom-[max(1.25rem,env(safe-area-inset-bottom))] z-[70] flex justify-center px-4 in-[.with-contact-bar]:bottom-[calc(5.5rem+env(safe-area-inset-bottom))]'
  document.body.append(host)
  return { el: host, fresh: true }
}

export interface ToastAction {
  label: string
  onClick: () => void
}

/** Muestra `message` unos segundos (reemplaza al anterior). */
export function publicToast(message: string, action?: ToastAction) {
  if (typeof document === 'undefined') return
  const { el, fresh } = ensureHost()
  const pill = document.createElement('div')
  pill.className =
    'flex max-w-md items-center gap-3 rounded-full bg-foreground py-2.5 pr-2.5 pl-4 font-medium text-background text-sm shadow-lg transition-[translate,opacity] duration-300 ease-(--ease-out-expo) starting:translate-y-2 starting:opacity-0 data-[closing]:translate-y-1 data-[closing]:opacity-0 motion-reduce:transition-none'
  const label = document.createElement('span')
  label.className = action ? 'min-w-0' : 'min-w-0 pr-1.5'
  label.textContent = message
  pill.append(label)
  if (action) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className =
      'pointer-events-auto -my-2 h-10 shrink-0 rounded-full px-3 font-semibold text-background underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-background'
    button.textContent = action.label
    button.addEventListener('click', () => {
      action.onClick()
      close(pill)
    })
    pill.append(button)
  }
  latest = pill
  // Una región `aria-live` recién creada no anuncia lo que se escribe en el mismo instante (y si
  // antes del cuadro llega otro aviso, gana el más reciente).
  if (fresh) {
    requestAnimationFrame(() => {
      if (latest === pill) el.replaceChildren(pill)
    })
  } else {
    el.replaceChildren(pill)
  }
  clearTimeout(timer)
  timer = setTimeout(() => close(pill), action ? VISIBLE_WITH_ACTION_MS : VISIBLE_MS)
}

function close(pill: HTMLElement) {
  pill.dataset.closing = ''
  setTimeout(() => pill.remove(), 300)
}
