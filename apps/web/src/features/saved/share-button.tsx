import { Link2, MessageCircle, Share } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { publicToast } from './public-toast'

/*
 * "Compartir" de la ficha pública, sin librerías:
 *  - Móvil/tableta (puntero táctil) con `navigator.share`: la hoja nativa del sistema (título + URL
 *    canónica de la ficha, sin filtros ni anclas).
 *  - Si no (escritorio o navegador sin la API): un menú con "WhatsApp" (wa.me con texto y URL) y
 *    "Copiar enlace". Es un desplegable simple (botón con `aria-expanded`): Escape o un clic fuera
 *    lo cierran y el foco vuelve al botón.
 */

type ShareFn = (data: ShareData) => Promise<void>

function nativeShare(): ShareFn | null {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return null
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false
  return coarse ? navigator.share.bind(navigator) : null
}

/** URL canónica de la ficha (mismo origen; sin query ni hash). */
export function propertyShareUrl(slug: string, id: string): string {
  return `${window.location.origin}/p/${encodeURIComponent(slug)}/propiedades/${encodeURIComponent(id)}`
}

export const shareWhatsappHref = (title: string, url: string) =>
  `https://wa.me/?text=${encodeURIComponent(`Mira este inmueble: ${title} ${url}`)}`

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

const item =
  'flex h-11 w-full items-center gap-3 rounded-lg px-3 text-left font-medium text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent'

export function ShareButton({
  title,
  slug,
  id,
  className,
}: {
  title: string
  slug: string
  id: string
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState('')
  const menuId = useId()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (focus: boolean) => {
      setOpen(false)
      if (focus) trigger.current?.focus()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close(true)
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  const onClick = async () => {
    const shareUrl = propertyShareUrl(slug, id)
    const share = nativeShare()
    if (share) {
      try {
        await share({ title, url: shareUrl })
        return
      } catch (err) {
        // Cancelar la hoja no es un error; si el sistema la rechaza, se ofrece el menú.
        if (err instanceof DOMException && err.name === 'AbortError') return
      }
    }
    setUrl(shareUrl)
    setOpen((v) => !v)
  }

  return (
    <div ref={root} className={cn('relative', className)}>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => void onClick()}
        className="inline-flex h-10 select-none items-center gap-2 rounded-lg px-3 font-medium text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/45"
      >
        <Share className="size-[1.125rem]" aria-hidden="true" />
        <span className="max-sm:sr-only">Compartir</span>
      </button>
      {open && (
        <div
          id={menuId}
          className="absolute top-full right-0 z-40 mt-2 grid w-56 gap-0.5 rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lg [animation:pop-in_0.18s_var(--ease-out-expo)] motion-reduce:animate-none"
        >
          <a
            href={shareWhatsappHref(title, url)}
            target="_blank"
            rel="noopener noreferrer"
            className={item}
            onClick={() => setOpen(false)}
          >
            <MessageCircle className="size-4 text-[#1f7a46]" aria-hidden="true" />
            WhatsApp
          </a>
          <button
            type="button"
            className={item}
            onClick={async () => {
              const ok = await copy(url)
              setOpen(false)
              trigger.current?.focus()
              publicToast(ok ? 'Enlace copiado' : 'No se pudo copiar el enlace')
            }}
          >
            <Link2 className="size-4" aria-hidden="true" />
            Copiar enlace
          </button>
        </div>
      )}
    </div>
  )
}
