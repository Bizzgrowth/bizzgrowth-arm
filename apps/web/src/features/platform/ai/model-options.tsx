import type { AiModel, AiProvider } from '@inmobiliaria/contracts'
import { SelectGroup, SelectItem, SelectLabel, SelectSeparator } from '@/components/ui/select'

/*
 * Lista de modelos de un proveedor para un selector: los que RESPONDEN con la clave van
 * primero (el recomendado de Google arriba de todo) y los que el proveedor lista pero no
 * responden quedan aparte, deshabilitados y con su motivo. `available` ausente = no se pudo
 * verificar: se deja elegir (la API vuelve a probarlo al guardar la cadena).
 */

/** Modelo que recomienda cada proveedor para texto barato y rápido (solo Google lo define). */
export const RECOMMENDED_MODEL: Partial<Record<AiProvider, string>> = {
  gemini: 'gemini-3.5-flash-lite',
}

export const isUsable = (m: AiModel) => m.available !== false

export function splitModels(provider: AiProvider, models: AiModel[]) {
  const best = RECOMMENDED_MODEL[provider]
  const usable = models.filter(isUsable)
  usable.sort((a, b) => Number(b.id === best) - Number(a.id === best))
  return { usable, unavailable: models.filter((m) => !isUsable(m)), best }
}

export function modelText(m: AiModel) {
  return m.label === m.id ? m.id : `${m.label} · ${m.id}`
}

export function ModelOptions({
  provider,
  models,
  describe = modelText,
}: {
  provider: AiProvider
  models: AiModel[]
  describe?: (m: AiModel) => string
}) {
  const { usable, unavailable, best } = splitModels(provider, models)
  return (
    <>
      {usable.map((m) => (
        <SelectItem key={m.id} value={m.id}>
          {describe(m)}
          {m.id === best && <span className="ml-1 text-primary text-xs">· recomendado</span>}
          {m.available === undefined && m.reason && (
            <span className="ml-1 text-muted-foreground text-xs">· sin verificar</span>
          )}
        </SelectItem>
      ))}
      {unavailable.length > 0 && (
        <>
          {usable.length > 0 && <SelectSeparator />}
          <SelectGroup>
            <SelectLabel>No disponibles con esta clave</SelectLabel>
            {unavailable.map((m) => (
              <SelectItem
                key={m.id}
                value={m.id}
                disabled
                className="h-auto items-start py-1.5"
                title={m.reason}
              >
                <span className="grid gap-0.5">
                  <span>{m.id}</span>
                  <span className="whitespace-normal text-muted-foreground text-xs">
                    {m.reason ?? 'El proveedor no responde con este modelo'}
                  </span>
                </span>
              </SelectItem>
            ))}
          </SelectGroup>
        </>
      )}
    </>
  )
}
