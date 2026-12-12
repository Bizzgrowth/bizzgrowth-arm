import type { ImportRowError } from '@inmobiliaria/contracts'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

/**
 * Errores de la vista previa fila por fila (la fila es la del archivo: la 1 son los
 * encabezados). Tabla con desplazamiento propio; en móvil, cada error en dos líneas.
 */
export function ErrorTable({
  errors,
  truncated,
  total,
}: {
  errors: (ImportRowError & { fieldLabel: string | null })[]
  truncated: boolean
  total: number
}) {
  return (
    <Card className="gap-3 pb-0">
      <CardHeader>
        <CardTitle>Filas con errores</CardTitle>
        <CardDescription>
          {total.toLocaleString('es-CO')}{' '}
          {total === 1 ? 'fila no se importará' : 'filas no se importarán'}. Corrígelas en tu
          archivo y vuelve a subirlo, o importa las demás y descarga después el CSV con las
          rechazadas.
          {truncated && ' Se muestran los primeros errores.'}
        </CardDescription>
      </CardHeader>
      <section
        className="max-h-96 overflow-auto border-t outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: contenedor desplazable (se recorre con el teclado)
        tabIndex={0}
        aria-label="Errores por fila"
      >
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-muted/90 text-left text-muted-foreground text-xs backdrop-blur">
            <tr>
              <th scope="col" className="w-16 px-5 py-2 font-medium">
                Fila
              </th>
              <th scope="col" className="hidden w-48 px-3 py-2 font-medium sm:table-cell">
                Dato
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Problema
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {errors.map((e) => (
              <tr key={`${e.row}-${e.field ?? ''}-${e.message}`} className="align-top">
                <td className="px-5 py-2.5 font-medium tabular-nums">{e.row}</td>
                <td className="hidden px-3 py-2.5 text-muted-foreground sm:table-cell">
                  {e.fieldLabel ?? '—'}
                </td>
                <td className="px-3 py-2.5 text-pretty">{e.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </Card>
  )
}
