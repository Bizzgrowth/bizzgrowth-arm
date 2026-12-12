import { createContext, type ReactNode, useContext } from 'react'
import type { IslandName, IslandProps } from './island-names'

/*
 * Render ESTÁTICO de las páginas públicas (arquitectura de islas; FRONTEND.md › Entrada
 * pública). En el build, la página se pinta a HTML con este contexto en `true`: lo que no tiene
 * interacción queda como HTML y NUNCA se descarga como JS; cada parte interactiva se marca con
 * `<Island>` y se renderiza aparte como su propia raíz de React (así su HTML coincide exactamente
 * con lo que el navegador hidrata, ids de `useId` incluidos). En el panel (SPA) el contexto es
 * `false` y los mismos componentes se pintan completos como siempre.
 */
const StaticRenderContext = createContext(false)

export function StaticRender({ children }: { children: ReactNode }) {
  return <StaticRenderContext.Provider value>{children}</StaticRenderContext.Provider>
}

/** `true` mientras se genera el HTML estático de una página pública con islas. */
export function useStaticRender(): boolean {
  return useContext(StaticRenderContext)
}

/**
 * Marca de una isla en el HTML estático. El build (`src/prerender.tsx`) la rellena con el HTML de
 * la isla y el navegador la hidrata (`public-app/main.tsx`). `display: contents`: el contenedor no
 * altera la maquetación (la isla se comporta como si estuviera directamente en su padre).
 */
export function Island({ name, props }: { name: IslandName; props?: IslandProps }) {
  return (
    <div
      data-island={name}
      data-props={props && Object.keys(props).length ? JSON.stringify(props) : undefined}
      className="contents"
    />
  )
}
