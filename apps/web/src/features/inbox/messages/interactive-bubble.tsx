import type { Message } from '@inmobiliaria/contracts'
import { List, ListOrdered, MousePointerClick, SquareMousePointer } from 'lucide-react'
import { cn } from '@/lib/utils'

/*
 * Mensajes con opciones en la Bandeja (las dos vías se leen igual):
 *  - `MenuChips`: debajo del texto del Empleado IA, las opciones que se le ofrecieron al cliente
 *    como chips (botones o lista por la API oficial; numeradas por QR) con una marca discreta.
 *  - `ChoiceTag`: en la burbuja del cliente, «Eligió: Ver fotos» (por botón, número o texto).
 */

const KIND_LABEL = { buttons: 'Botones', list: 'Lista', numbered: 'Menú numerado' } as const
const KIND_ICON = { buttons: SquareMousePointer, list: List, numbered: ListOrdered } as const
const VIA_LABEL = {
  button: 'pulsó la opción',
  number: 'respondió con el número',
  emoji: 'respondió con el número',
  text: 'escribió la opción',
} as const

export function MenuChips({ msg, mine }: { msg: Message; mine: boolean }) {
  const menu = msg.menu
  if (!menu?.options.length) return null
  const Icon = KIND_ICON[menu.kind]
  return (
    <div className="mt-1.5 grid gap-1.5 px-0.5" data-testid="menu-chips">
      <span
        className={cn(
          'flex items-center gap-1 font-medium text-[0.6875rem] uppercase tracking-wide',
          mine ? 'text-primary-foreground/75' : 'text-muted-foreground',
        )}
      >
        <Icon className="size-3" aria-hidden="true" />
        {KIND_LABEL[menu.kind]}
        {menu.kind === 'list' && menu.button ? ` · ${menu.button}` : ''}
      </span>
      <ul className="flex flex-wrap gap-1.5" aria-label="Opciones ofrecidas">
        {menu.options.map((o, i) => (
          <li
            key={o.id}
            title={o.description ?? undefined}
            className={cn(
              'inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs',
              mine
                ? 'border-primary-foreground/35 bg-primary-foreground/10 text-primary-foreground'
                : 'border-border bg-muted/60',
            )}
          >
            {menu.kind === 'numbered' && (
              <span
                aria-hidden="true"
                className={cn(
                  'grid size-4 shrink-0 place-items-center rounded-full font-semibold text-[0.625rem]',
                  mine ? 'bg-primary-foreground/20' : 'bg-primary/10 text-primary',
                )}
              >
                {i + 1}
              </span>
            )}
            <span className="truncate">
              {menu.kind === 'numbered' && <span className="sr-only">{i + 1}. </span>}
              {o.title}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ChoiceTag({ msg, mine }: { msg: Message; mine: boolean }) {
  const c = msg.choice
  if (!c) return null
  // `pr-5`: deja libre la esquina del chevrón del menú del mensaje.
  return (
    <div className="mb-1 pr-5">
      <span
        className={cn(
          'inline-flex max-w-full items-center gap-1.5 rounded-full px-2 py-0.5 font-medium text-xs',
          mine ? 'bg-primary-foreground/15 text-primary-foreground' : 'bg-primary/10 text-primary',
        )}
        title={`El cliente ${VIA_LABEL[c.via]}${c.raw ? ` («${c.raw}»)` : ''}`}
        data-testid="menu-choice"
      >
        <MousePointerClick className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">Eligió: {c.title}</span>
      </span>
    </div>
  )
}
