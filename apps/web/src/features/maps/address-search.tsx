import type { GeoPlace } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Loader2, LocateFixed, MapPin, Search, X } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { useDebouncedValue } from '@/components/shared/use-debounced-value'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { type GeoPlaceFilter, geoSearchQuery } from './api'
import { areaPlace, precisionBadge } from './geo-precision'

/**
 * Buscador de direcciones con autocompletar (patrón combobox ARIA: flechas, Enter, Escape).
 * Espera 250 ms y 3 letras antes de consultar (con Photon propio una búsqueda tarda ~100 ms:
 * la espera es lo que más se nota); las respuestas se cachean en la API y aquí.
 * Busca solo en el municipio del formulario (`city`/`state`); entiende direcciones
 * colombianas ("Calle 7 #3A-2") y, si no encuentra nada, ofrece el centro del municipio.
 */
export function AddressSearch({
  bias,
  city,
  state,
  onSelect,
  className,
}: GeoPlaceFilter & {
  bias?: { lat: number; lng: number }
  /** `typed` = el texto tal como lo escribió el usuario. */
  onSelect: (place: GeoPlace, typed: string) => void
  className?: string
}) {
  const id = useId()
  const listId = `${id}-list`
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [chosen, setChosen] = useState<string | null>(null)
  const debounced = useDebouncedValue(text, 250)
  // Tras elegir un resultado el texto es su etiqueta: no se vuelve a buscar.
  const query = useQuery(
    geoSearchQuery(debounced === chosen ? '' : debounced, { bias, city, state }),
  )
  const ready = debounced.trim().length >= 3
  const found = ready ? (query.data?.items ?? []) : []
  const area = ready ? query.data?.area : null
  const typing = text.trim() !== debounced.trim()
  const busy = (typing && text.trim().length >= 3) || query.isFetching
  const unavailable = query.data && !query.data.available
  // Sin resultados dentro del municipio: se ofrece su centro (nunca otra ciudad).
  const fallback = !busy && found.length === 0 && area ? areaPlace(area) : null
  const items = fallback ? [fallback] : found
  // El resaltado se deriva en el MISMO render en que llegan los resultados. Antes solo lo
  // fijaba un efecto (render siguiente): un Enter justo al aparecer la lista leía -1 y no elegía
  // nada (pasaba con la máquina cargada y lo puede hacer quien escribe y pulsa Enter rápido).
  const current = items.length === 0 ? -1 : active >= 0 && active < items.length ? active : 0

  useEffect(() => {
    setActive(items.length ? 0 : -1)
  }, [items.length])

  const choose = (place: GeoPlace | undefined) => {
    if (!place) return
    onSelect(place, text.trim())
    setText(place.label)
    setChosen(place.label)
    setOpen(false)
  }

  const showList = open && text.trim().length >= 3
  let status = ''
  if (showList && !busy) {
    if (unavailable)
      status = 'La búsqueda de direcciones no está disponible ahora. Ubica el inmueble en el mapa.'
    else if (fallback)
      status = `No encontramos esa dirección exacta en ${fallback.city}. Prueba con la vía y la placa (p. ej. "Calle 7 # 3A-2") o el nombre del edificio.`
    else if (items.length === 0)
      status = 'Sin resultados. Prueba con barrio y ciudad, o haz clic en el mapa.'
  }

  return (
    <div className={cn('relative', className)}>
      <Input
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && current >= 0 ? `${id}-opt-${current}` : undefined}
        aria-label="Buscar dirección o lugar"
        placeholder={
          city?.trim()
            ? `Dirección o lugar en ${city.trim()} (p. ej. Calle 7 # 3A-2)`
            : 'Buscar dirección, barrio o lugar…'
        }
        autoComplete="off"
        value={text}
        leading={<Search />}
        trailing={
          busy ? (
            <Loader2
              className="mr-2 size-4 animate-spin text-muted-foreground"
              aria-hidden="true"
            />
          ) : text ? (
            <button
              type="button"
              aria-label="Borrar búsqueda"
              onClick={() => {
                setText('')
                setOpen(false)
              }}
              className="mr-1 rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          ) : null
        }
        onChange={(e) => {
          setText(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setOpen(true)
            if (items.length) setActive((current + 1) % items.length)
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            if (items.length) setActive((current - 1 + items.length) % items.length)
          } else if (e.key === 'Enter') {
            // Nunca envía el formulario de la propiedad.
            e.preventDefault()
            if (showList) choose(items[current])
          } else if (e.key === 'Escape' && showList) {
            e.preventDefault()
            e.stopPropagation()
            setOpen(false)
          }
        }}
      />
      {showList && (items.length > 0 || status) && (
        <div className="absolute inset-x-0 top-full z-20 mt-1.5 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg anim-pop">
          {status && fallback && (
            <p className="border-b px-3 py-2.5 text-muted-foreground text-sm">{status}</p>
          )}
          <div
            id={listId}
            role="listbox"
            aria-label="Direcciones encontradas"
            className="max-h-72 overflow-y-auto p-1"
          >
            {items.map((place, i) => {
              const badge = precisionBadge(place)
              const Icon = place.precision === 'ciudad' ? LocateFixed : MapPin
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: el teclado se maneja en el input (combobox)
                <div
                  key={place.id}
                  id={`${id}-opt-${i}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={i === current}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(place)}
                  className={cn(
                    'flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 text-sm',
                    i === current && 'bg-accent text-accent-foreground',
                  )}
                >
                  <Icon
                    className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="grid min-w-0 flex-1">
                    <span
                      className={cn(
                        'font-medium',
                        place.precision === 'ciudad' ? 'line-clamp-2' : 'truncate',
                      )}
                    >
                      {place.precision === 'ciudad'
                        ? `Ubicar el centro de ${place.city} y ajustar el pin`
                        : place.name}
                    </span>
                    <span className="truncate text-muted-foreground text-xs">
                      {place.label.replace(`${place.name}, `, '')}
                    </span>
                    {badge && (
                      <span className="mt-1 w-fit rounded-full border bg-background/60 px-2 py-0.5 text-[0.6875rem] text-muted-foreground">
                        {badge}
                      </span>
                    )}
                  </span>
                </div>
              )
            })}
          </div>
          {status && !fallback && (
            <p className="px-3 py-2.5 text-muted-foreground text-sm">{status}</p>
          )}
          <p className="border-t px-3 py-1.5 text-[0.6875rem] text-muted-foreground">
            Resultados © colaboradores de OpenStreetMap
          </p>
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {showList && !busy ? (found.length ? `${found.length} resultados` : status) : ''}
      </span>
    </div>
  )
}
