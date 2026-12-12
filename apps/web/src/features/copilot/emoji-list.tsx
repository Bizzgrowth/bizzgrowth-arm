import { COPILOT_CONFIRM_MAX_EMOJIS, emojiKey, isSingleEmoji } from '@inmobiliaria/contracts'
import { Plus, X } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

/*
 * Una lista de «Confirmar con emojis» (los que confirman o los que cancelan): chips que se
 * quitan, «Agregar» con una paleta corta de sugeridos y una entrada libre (pegar o escribir con el
 * teclado de emojis). Lo que ya está en la OTRA lista aparece deshabilitado: un emoji no puede
 * confirmar y cancelar a la vez (la API también lo rechaza).
 */

export function EmojiList({
  label,
  hint,
  tone,
  value,
  other,
  suggested,
  disabled,
  onChange,
}: {
  label: string
  hint: string
  tone: 'yes' | 'no'
  value: string[]
  /** Emojis de la otra lista (no se pueden repetir aquí). */
  other: string[]
  suggested: readonly string[]
  disabled?: boolean
  onChange: (next: string[]) => void
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [free, setFree] = useState('')
  const [error, setError] = useState<string | null>(null)
  const full = value.length >= COPILOT_CONFIRM_MAX_EMOJIS
  const has = (list: string[], e: string) => list.some((x) => emojiKey(x) === emojiKey(e))

  function add(raw: string) {
    const e = raw.trim()
    if (!isSingleEmoji(e)) return setError('Escribe o pega un solo emoji (sin texto ni números).')
    if (has(other, e)) {
      return setError(`${e} ya está en la otra lista: un emoji no puede confirmar y cancelar.`)
    }
    if (has(value, e)) return setError(`${e} ya está en la lista.`)
    if (full) return setError(`Máximo ${COPILOT_CONFIRM_MAX_EMOJIS} emojis.`)
    setError(null)
    setFree('')
    onChange([...value, e])
  }

  const chip =
    tone === 'yes'
      ? 'border-success/30 bg-success/8 dark:bg-success/14'
      : 'border-destructive/30 bg-destructive/6 dark:bg-destructive/14'

  return (
    <fieldset className="grid min-w-0 content-start gap-2.5" aria-describedby={`${id}-hint`}>
      <legend className="flex w-full items-center justify-between gap-2 font-medium text-sm">
        <span>{label}</span>
        <span className="font-normal text-muted-foreground text-xs tabular-nums">
          {value.length}/{COPILOT_CONFIRM_MAX_EMOJIS}
        </span>
      </legend>
      <p id={`${id}-hint`} className="text-pretty text-muted-foreground text-xs">
        {hint}
      </p>
      <ul className="flex min-h-11 flex-wrap items-center gap-1.5">
        <AnimatePresence initial={false}>
          {value.map((e) => (
            <m.li
              key={emojiKey(e)}
              layout
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.6 }}
              transition={{ type: 'spring', stiffness: 520, damping: 30 }}
              className={cn('flex h-10 items-center gap-0.5 rounded-full border pr-1 pl-2.5', chip)}
            >
              <span className="text-xl leading-none" role="img" aria-label={e}>
                {e}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-7 rounded-full text-muted-foreground hover:text-foreground"
                disabled={disabled}
                onClick={() => onChange(value.filter((x) => x !== e))}
                aria-label={`Quitar ${e} de «${label}»`}
              >
                <X className="size-3.5" aria-hidden="true" />
              </Button>
            </m.li>
          ))}
        </AnimatePresence>
        {value.length === 0 && (
          <li className="text-muted-foreground text-xs">
            Ninguno: con emojis no se {tone === 'yes' ? 'confirma' : 'cancela'}.
          </li>
        )}
        <li>
          <Popover
            open={open}
            onOpenChange={(o) => {
              setOpen(o)
              setError(null)
            }}
          >
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-10 rounded-full border-dashed"
                disabled={disabled || full}
                aria-label={`Agregar un emoji a «${label}»`}
              >
                <Plus aria-hidden="true" />
                Agregar
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="grid w-[min(20rem,calc(100vw-2rem))] gap-3">
              <p className="font-medium text-sm">Sugeridos</p>
              <div className="grid grid-cols-5 gap-1.5">
                {suggested.map((e) => {
                  const taken = has(value, e) || has(other, e)
                  return (
                    <button
                      key={e}
                      type="button"
                      disabled={taken}
                      onClick={() => add(e)}
                      title={taken ? `${e} ya está en una lista` : `Agregar ${e}`}
                      aria-label={taken ? `${e} (ya está en una lista)` : `Agregar ${e}`}
                      className="flex h-11 items-center justify-center rounded-lg border bg-background text-xl transition hover:scale-105 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30"
                    >
                      {e}
                    </button>
                  )
                })}
              </div>
              <form
                className="flex gap-2"
                onSubmit={(ev) => {
                  ev.preventDefault()
                  add(free)
                }}
              >
                <Input
                  value={free}
                  onChange={(ev) => {
                    setFree(ev.target.value)
                    setError(null)
                  }}
                  placeholder="Otro: pega un emoji"
                  aria-label="Otro emoji"
                  aria-invalid={Boolean(error)}
                  className="h-10 min-w-0 flex-1 text-lg"
                  maxLength={16}
                />
                <Button type="submit" size="default" variant="secondary" disabled={!free.trim()}>
                  Agregar
                </Button>
              </form>
              {error && (
                <p role="alert" className="text-destructive text-xs">
                  {error}
                </p>
              )}
            </PopoverContent>
          </Popover>
        </li>
      </ul>
    </fieldset>
  )
}
