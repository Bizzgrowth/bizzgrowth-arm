import {
  ASSISTANT_CORE_GUARANTEES,
  ASSISTANT_NODE_GUARANTEES,
  type AssistantNodeId,
} from '@inmobiliaria/contracts'
import { ChevronDown, ShieldCheck } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * «Garantías que no se pueden cambiar» (solo lectura): las propias del nodo y, plegadas, las de
 * todo el asistente. Explican por qué esos comportamientos no aparecen como opciones.
 */
export function Guarantees({ node, className }: { node: AssistantNodeId; className?: string }) {
  return (
    <section
      aria-labelledby={`guarantees-${node}`}
      className={cn('grid gap-3 rounded-2xl border border-dashed bg-muted/30 p-4', className)}
    >
      <div className="flex items-start gap-2.5">
        <ShieldCheck className="mt-0.5 size-4.5 shrink-0 text-success" aria-hidden="true" />
        <div className="grid gap-0.5">
          <h3 id={`guarantees-${node}`} className="font-semibold text-sm">
            Garantías que no se pueden cambiar
          </h3>
          <p className="text-muted-foreground text-xs">
            Protegen a tus clientes y a tu inmobiliaria. Tus instrucciones siempre van debajo de
            ellas.
          </p>
        </div>
      </div>
      <ul className="grid gap-1.5 pl-7 text-sm">
        {ASSISTANT_NODE_GUARANTEES[node].map((g) => (
          <li key={g} className="list-disc marker:text-muted-foreground/60">
            {g}
          </li>
        ))}
      </ul>
      <details className="group pl-7">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1 font-medium text-primary text-xs ac-summary">
          Ver las garantías del Empleado IA
          <ChevronDown
            className="size-3.5 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <ul className="mt-2 grid gap-1.5 pl-4 text-muted-foreground text-xs">
          {ASSISTANT_CORE_GUARANTEES.map((g) => (
            <li key={g} className="list-disc marker:text-muted-foreground/50">
              {g}
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}
