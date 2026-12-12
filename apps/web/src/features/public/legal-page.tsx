import {
  LEGAL_BRAND,
  LEGAL_DOCUMENT_KEYS,
  LEGAL_DOCUMENTS,
  type LegalDocumentKey,
  legalCompanyValue,
  legalDateText,
} from '@inmobiliaria/contracts/legal'
import { ArrowLeft, FileText } from 'lucide-react'
import type { ReactNode } from 'react'
import { BrandLogo } from '@/components/brand'
import { TooltipProvider } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { LegalAdminNote, useLegalState } from './legal-company'
import { PublicThemeToggle } from './public-theme-toggle'
import { useLenis } from './use-lenis'

export interface LegalSection {
  /** Ancla de la sección (`/privacy#derechos`). */
  id: string
  title: string
  body: ReactNode
}

const linkFocus = 'outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40'

/** Índice del documento (lista ordenada de anclas). */
function LegalToc({ sections, className }: { sections: LegalSection[]; className?: string }) {
  return (
    <ol className={cn('grid gap-1 text-sm', className)}>
      {sections.map((s, i) => (
        <li key={s.id}>
          <a
            href={`#${s.id}`}
            className={cn(
              'flex gap-2 rounded-md px-2 py-1.5 text-muted-foreground leading-snug transition-colors hover:bg-muted hover:text-foreground',
              linkFocus,
            )}
          >
            <span className="w-5 shrink-0 text-right text-primary tabular-nums">{i + 1}.</span>
            <span>{s.title}</span>
          </a>
        </li>
      ))}
    </ol>
  )
}

/**
 * Documento legal público. Pre-renderizado en el build: el contenido es visible desde el
 * primer pintado (sin animaciones que lo oculten), con índice fijo al costado en escritorio y
 * desplegable en móvil, anclas por sección, versión y fecha (de `LEGAL_DOCUMENTS`). Documento
 * vigente; los datos de la empresa los configura el operador (`LegalAdminNote` avisa al
 * administrador mientras falten o los textos no estén revisados).
 */
export function LegalPage({
  doc,
  intro,
  sections,
}: {
  doc: LegalDocumentKey
  intro: ReactNode
  sections: LegalSection[]
}) {
  useLenis()
  const meta = LEGAL_DOCUMENTS[doc]
  return (
    <TooltipProvider>
      <div className="min-h-dvh bg-background text-foreground">
        <a
          href="#contenido-legal"
          className="sr-only z-[60] rounded-md bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
        >
          Saltar al contenido
        </a>
        <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur-lg">
          <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
            <a
              href="/"
              className={cn('flex items-center gap-2.5 rounded-lg', linkFocus)}
              aria-label="Bizzgrowth ARM, ir al inicio"
            >
              <BrandLogo size="sm" />
            </a>
            <div className="ml-auto">
              <PublicThemeToggle />
            </div>
          </div>
        </header>

        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-10 sm:px-6 sm:py-14 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-14">
          <aside className="hidden lg:block">
            <nav
              aria-label="Índice del documento"
              className="sticky top-24 grid max-h-[calc(100dvh-7.5rem)] gap-3 overflow-y-auto overscroll-contain pb-4 [scrollbar-width:thin]"
            >
              <p className="px-2 font-semibold text-xs uppercase tracking-wider">Contenido</p>
              <LegalToc sections={sections} />
            </nav>
          </aside>

          <main id="contenido-legal" className="min-w-0 max-w-[46rem]">
            <div className="grid gap-5">
              <a
                href="/"
                className={cn(
                  '-ml-1 inline-flex w-fit items-center gap-1.5 rounded-md px-1 py-1 text-muted-foreground text-sm hover:text-foreground',
                  linkFocus,
                )}
              >
                <ArrowLeft className="size-4" aria-hidden="true" />
                Volver al inicio
              </a>
              <LegalAdminNote />
              <h1 className="text-balance font-medium font-serif text-4xl tracking-tight sm:text-5xl">
                {meta.title}
              </h1>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-sm">
                <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium text-foreground text-xs">
                  <FileText className="size-3.5" aria-hidden="true" />
                  Versión {meta.version}
                </span>
                <span>Vigente desde el {legalDateText(meta.updatedAt)}</span>
              </p>
              <div className="grid gap-3 text-base text-muted-foreground leading-relaxed sm:text-lg [&_a]:font-medium [&_a]:text-primary [&_a]:underline-offset-4 hover:[&_a]:underline">
                {intro}
              </div>
            </div>

            <details className="group mt-8 rounded-xl border bg-card lg:hidden">
              <summary
                className={cn(
                  'flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 font-semibold text-sm [&::-webkit-details-marker]:hidden',
                  linkFocus,
                )}
              >
                Contenido ({sections.length} secciones)
                <span
                  aria-hidden="true"
                  className="text-muted-foreground transition-transform group-open:rotate-180"
                >
                  ▾
                </span>
              </summary>
              <nav aria-label="Índice del documento" className="border-t px-2 py-2">
                <LegalToc sections={sections} />
              </nav>
            </details>

            <div className="mt-10 grid gap-11">
              {sections.map((s, i) => (
                <section
                  key={s.id}
                  id={s.id}
                  aria-labelledby={`${s.id}-titulo`}
                  // Secciones fuera de pantalla sin maquetar hasta acercarse.
                  className="grid scroll-mt-24 gap-3 [content-visibility:auto] [contain-intrinsic-size:auto_16rem]"
                >
                  <h2 id={`${s.id}-titulo`} className="text-balance font-semibold text-xl">
                    <span className="mr-2 text-primary tabular-nums">{i + 1}.</span>
                    {s.title}
                  </h2>
                  <div className="grid gap-3 text-foreground/85 leading-relaxed [&_a]:font-medium [&_a]:text-primary [&_a]:underline-offset-4 hover:[&_a]:underline">
                    {s.body}
                  </div>
                </section>
              ))}
            </div>
          </main>
        </div>
        <LegalFooter current={doc} />
      </div>
    </TooltipProvider>
  )
}

/** Pie con todos los documentos legales (fuente: `LEGAL_DOCUMENTS`). */
function LegalFooter({ current }: { current: LegalDocumentKey }) {
  const owner = legalCompanyValue('razonSocial', useLegalState().config.company) ?? LEGAL_BRAND
  return (
    <footer className="border-t">
      <div className="mx-auto grid max-w-6xl gap-4 px-4 py-8 text-muted-foreground text-sm sm:px-6 md:grid-cols-[auto_1fr] md:items-start md:gap-10">
        <span>
          © {new Date().getFullYear()} {owner}
        </span>
        <nav aria-label="Documentos legales">
          <ul className="flex flex-wrap gap-x-5 gap-y-2 md:justify-end">
            {LEGAL_DOCUMENT_KEYS.map((key) => (
              <li key={key}>
                <a
                  href={LEGAL_DOCUMENTS[key].path}
                  aria-current={key === current ? 'page' : undefined}
                  className={cn(
                    'rounded hover:text-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground',
                    linkFocus,
                  )}
                >
                  {LEGAL_DOCUMENTS[key].shortTitle}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  )
}

/** Lista con viñetas para el cuerpo de una sección legal. */
export function LegalList({ items }: { items: ReactNode[] }) {
  return (
    <ul className="grid list-disc gap-1.5 pl-5 marker:text-primary">
      {items.map((item, i) => (
        // Contenido estático: el orden nunca cambia.
        // biome-ignore lint/suspicious/noArrayIndexKey: lista fija sin identificadores propios
        <li key={i}>{item}</li>
      ))}
    </ul>
  )
}

/** Recuadro de "dato clave" (plazos, contacto) dentro de una sección. */
export function LegalCallout({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border bg-muted/40 p-4 text-sm leading-relaxed">{children}</div>
}
