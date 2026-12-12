import { CircleCheckBig, MessageSquareText, UserRoundPlus } from 'lucide-react'

/*
 * «Cómo se usa» el copiloto, en 3 pasos (los mismos que explica la ayuda por WhatsApp).
 * «Avisos al equipo» dice DÓNDE (grupos); esta sección, QUIÉN.
 */

const STEPS = [
  {
    icon: UserRoundPlus,
    title: 'Agrega y conecta',
    text: 'Agrega a la persona y pulsa «Conectar WhatsApp»: desde su celular envía a la línea el código que aparece (COPILOTO 123456).',
  },
  {
    icon: MessageSquareText,
    title: 'Escríbele',
    text: 'Por chat directo a la línea o, en un grupo marcado en «Avisos al equipo» con «Copiloto del equipo», mencionándola con @. «ayuda» muestra lo que puede hacer.',
  },
  {
    icon: CircleCheckBig,
    title: 'Confirma con SÍ',
    text: 'Antes de cambiar algo muestra el resumen y solo lo hace si quien lo pidió responde SÍ (10 min).',
  },
] as const

export function CopilotHowTo() {
  return (
    <section aria-label="Cómo se usa" className="grid gap-2">
      <h4 className="font-medium text-sm">Cómo se usa</h4>
      <ol className="grid gap-2 md:grid-cols-3">
        {STEPS.map((s, i) => (
          <li
            key={s.title}
            className="flex gap-3 rounded-xl border bg-muted/30 p-3 transition-colors hover:bg-muted/50"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary text-xs">
              {i + 1}
            </span>
            <span className="grid content-start gap-0.5">
              <span className="flex items-center gap-1.5 font-medium text-sm">
                <s.icon className="size-3.5 text-primary" aria-hidden="true" />
                {s.title}
              </span>
              <span className="text-pretty text-muted-foreground text-xs leading-relaxed">
                {s.text}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
