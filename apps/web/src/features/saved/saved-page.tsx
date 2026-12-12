import { ArrowLeft } from 'lucide-react'
import { type ReactNode, useEffect } from 'react'
import { PortalFooter, PortalHeader } from '@/features/portal/portal-chrome'
import { Island } from '@/public-app/static-render'
import { SavedList } from './saved-list'
import { SAVED_TITLE } from './seo'

/*
 * `/guardados` (pública y `noindex`): los inmuebles guardados en este navegador. Igual que
 * el portal: pre-renderizada con la lista como isla (`saved-list`) en la entrada pública, y
 * completa con React en el panel (SPA) como respaldo.
 */

const SHELL = 'mx-auto w-full max-w-[100rem] px-4 sm:px-6 lg:px-10'

function SavedLayout({ list }: { list: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <PortalHeader />
      <main className="flex-1">
        <div className={`${SHELL} grid gap-8 pt-6 pb-20 sm:gap-10 sm:pt-10 lg:pb-28`}>
          <header className="grid gap-4">
            <a
              href="/"
              className="-ml-2 inline-flex h-10 w-fit items-center gap-2 rounded-lg px-2 font-medium text-muted-foreground text-sm outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/45"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              Volver a los inmuebles
            </a>
            <div className="grid max-w-2xl gap-3">
              <h1 className="font-medium font-serif text-[2.4rem] leading-[1.05] tracking-tight sm:text-5xl">
                Tus guardados
              </h1>
              <p className="text-lg text-muted-foreground">
                Los inmuebles que marcaste con el corazón, listos para comparar. No necesitas
                cuenta: quedan guardados en este navegador.
              </p>
            </div>
          </header>
          {list}
        </div>
      </main>
      <PortalFooter />
    </div>
  )
}

/** En el panel (SPA, con el router): la página completa con React. */
export function SavedPage() {
  useEffect(() => {
    document.title = SAVED_TITLE
  }, [])
  return <SavedLayout list={<SavedList />} />
}

/** ESTÁTICA (entrada pública): cabecera, título y pie en HTML; la lista es una isla. */
export function SavedStaticPage() {
  return <SavedLayout list={<Island name="saved-list" />} />
}
