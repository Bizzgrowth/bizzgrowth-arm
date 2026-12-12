import type { PropertyMedia } from '@inmobiliaria/contracts'
import { CheckCheck, Clapperboard, Play } from 'lucide-react'
import type { ReactNode } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { replyBatches } from './selection'

interface PreviewItem {
  url: string
  media?: PropertyMedia
  video: boolean
}

/**
 * Vista previa de cómo le llega al cliente: su pregunta, la respuesta del asistente y el
 * álbum (cuadrícula como la de WhatsApp, «+N» si hay más de 4) con UN solo pie en la primera
 * foto. El pie es el mismo que arma la API (`media-batch.ts` › `albumCaption`).
 */
export function WhatsappPreview({
  open,
  onOpenChange,
  title,
  items,
  selected,
  perReply,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  items: PreviewItem[]
  selected: boolean
  perReply: number
}) {
  const batches = replyBatches(items, selected ? perReply : Math.min(perReply, 1))
  const first = batches[0] ?? []
  const total = items.length
  const caption = !selected
    ? `📷 ${title}\nMás fotos en la ficha: …/propiedades/…`
    : first.length >= total
      ? `📷 ${title}`
      : `📷 ${title} · 1–${first.length} de ${total}\n¿Te mando más? Escríbeme «más fotos» 😊`
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md gap-3 p-0 sm:max-w-md">
        <div className="grid gap-1 px-5 pt-5">
          <DialogTitle>Así le llega al cliente</DialogTitle>
          <DialogDescription>
            Cuando muestra interés en esta propiedad o pide fotos. En un listado nunca se envían.
          </DialogDescription>
        </div>
        <div
          className="mx-3 grid max-h-[60vh] gap-2 overflow-y-auto rounded-xl bg-muted p-3"
          role="img"
          aria-label={`Ejemplo de chat: el cliente pide fotos de ${title} y recibe ${first.length} ${first.length === 1 ? 'archivo' : 'archivos'}`}
        >
          <Bubble mine>¿Me mandas fotos del {title}? 🙏</Bubble>
          <Bubble>¡Claro! Aquí van 👇</Bubble>
          {perReply === 0 || first.length === 0 ? (
            <Bubble>
              <span className="text-muted-foreground italic">
                Por ahora el Empleado IA no envía fotos por el chat: comparte el enlace de la ficha.
              </span>
            </Bubble>
          ) : (
            <div className="w-64 max-w-xs rounded-xl rounded-tl-sm bg-card p-1 shadow-xs">
              <Album items={first} />
              <p className="whitespace-pre-line px-1.5 pt-1.5 pb-0.5 text-sm leading-snug">
                {caption}
              </p>
              <Time />
            </div>
          )}
        </div>
        <p className="px-5 pb-5 text-muted-foreground text-xs">
          {selected && batches.length > 1
            ? `Si escribe «más fotos», le llegan las siguientes en tandas: ${batches
                .map((b, i) => {
                  const from = i * perReply + 1
                  return b.length > 1 ? `${from}–${from + b.length - 1}` : `${from}`
                })
                .join(' · ')}. Nunca repite las que ya vio.`
            : selected
              ? 'Le llegan todas de una vez, sin repetirlas después.'
              : 'Sin fotos elegidas, solo la portada con el enlace a la ficha para ver el resto.'}
        </p>
      </DialogContent>
    </Dialog>
  )
}

function Album({ items }: { items: PreviewItem[] }) {
  const shown = items.slice(0, 4)
  const extra = items.length - shown.length
  return (
    <div
      className={`grid gap-0.5 overflow-hidden rounded-lg ${
        shown.length === 1 ? '' : shown.length === 3 ? 'grid-cols-3' : 'grid-cols-2'
      }`}
    >
      {shown.map((it, i) => {
        const thumb = it.media?.thumbUrl ?? it.media?.posterUrl ?? (it.video ? null : it.url)
        const last = i === shown.length - 1 && extra > 0
        return (
          <span
            key={it.url}
            className={`relative block bg-muted ${shown.length === 1 ? 'aspect-[4/3]' : 'aspect-square'}`}
          >
            {thumb ? (
              <img src={thumb} alt="" className="size-full object-cover" loading="lazy" />
            ) : (
              <Clapperboard className="absolute inset-0 m-auto size-6 text-muted-foreground" />
            )}
            {it.video && (
              <span className="absolute inset-0 grid place-items-center">
                <span className="grid size-8 place-items-center rounded-full bg-black/55 text-white">
                  <Play className="ml-0.5 size-4 fill-current" aria-hidden="true" />
                </span>
              </span>
            )}
            {last && (
              <span className="absolute inset-0 grid place-items-center bg-black/50 font-semibold text-lg text-white">
                +{extra}
              </span>
            )}
          </span>
        )
      })}
    </div>
  )
}

function Bubble({ children, mine }: { children: ReactNode; mine?: boolean }) {
  return (
    <div
      className={
        mine
          ? 'max-w-xs justify-self-end rounded-xl rounded-tr-sm bg-success/20 px-2.5 py-1.5 text-sm shadow-xs'
          : 'max-w-xs rounded-xl rounded-tl-sm bg-card px-2.5 py-1.5 text-sm shadow-xs'
      }
    >
      {children}
      <Time mine={mine} />
    </div>
  )
}

function Time({ mine }: { mine?: boolean }) {
  return (
    <span className="flex items-center justify-end gap-0.5 px-1 text-[0.65rem] text-muted-foreground">
      10:24
      {mine && <CheckCheck className="size-3 text-primary" aria-hidden="true" />}
    </span>
  )
}
