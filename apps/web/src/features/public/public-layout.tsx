import { LEGAL_DOCUMENTS } from '@inmobiliaria/contracts/legal'
import { useQuery } from '@tanstack/react-query'
import { Mail, MapPin, MessageCircle, Phone, Search } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { TooltipProvider } from '@/components/ui/tooltip'
import { publicTenantQuery } from '@/features/public-catalog/api'
import { LISTING_HREF } from '@/features/public-catalog/back-to-listing'
import { CatalogNotFound } from '@/features/public-catalog/catalog-not-found'
import { contactHref } from '@/features/public-catalog/format'
import { SavedHeaderLink } from '@/features/saved/saved-link'
import { isApiError } from '@/lib/api-client'
import { slugToTitle } from '@/lib/slug'
import { PublicBrandMark } from './public-brand-mark'
import { PublicThemeToggle } from './public-theme-toggle'
import { useLenis } from './use-lenis'

const CONTACT_TEXT = 'Hola, quiero información sobre sus inmuebles'

/**
 * Layout del catálogo público de una inmobiliaria (`/p/:slug` y sus fichas): datos reales del
 * tenant. Enlaces normales: cada página pública es su propio documento.
 */
export function PublicLayout({
  slug,
  children,
  shell = false,
}: {
  slug: string
  children: ReactNode
  /** Esqueleto del build: el nombre del pie es un hueco que completa la API. */
  shell?: boolean
}) {
  // UNA sola marca en el sitio público: el logo lleva al inicio del portal (`/`) y
  // «Inmuebles» al listado del portal (sus filtros y paginación), no al catálogo `/p/:slug`.
  const home = '/'
  const listing = LISTING_HREF
  useLenis()
  const tenantQuery = useQuery(publicTenantQuery(slug))
  const tenant = tenantQuery.data

  if (tenantQuery.isError && isApiError(tenantQuery.error) && tenantQuery.error.isNotFound) {
    return <CatalogNotFound kind="tenant" slug={slug} />
  }

  const name = tenant?.name ?? slugToTitle(slug)
  const phone = tenant?.contactPhone ?? null
  const call = tenant?.contactChannel === 'phone'
  const ChannelIcon = call ? Phone : MessageCircle
  const ps = tenant?.publicSettings

  return (
    <TooltipProvider>
      <div className="flex min-h-dvh flex-col bg-background">
        <header className="sticky top-0 z-30 border-b bg-background/80 backdrop-blur-lg backdrop-saturate-150">
          <div className="mx-auto flex h-16 w-full max-w-[100rem] items-center gap-4 px-4 sm:px-6 lg:px-10">
            <a
              href={home}
              className="flex min-w-0 items-center gap-2.5 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30"
            >
              <PublicBrandMark logoUrl={tenant?.logoUrl} />
              {tenant ? (
                <span className="truncate font-display font-semibold">{name}</span>
              ) : (
                // Hueco que la API completa con el nombre en el esqueleto del documento.
                <Skeleton className="h-5 w-36" data-ssr-slot="tenant-name" />
              )}
            </a>
            {/* Todo a 40 px (como «Guardados», el tema y la cabecera del portal): antes se
                mezclaban botones de 32 y 40 px en la misma fila. */}
            <nav className="ml-auto flex items-center gap-1" aria-label="Catálogo">
              <Button variant="ghost" asChild className="hidden sm:inline-flex">
                <a href={listing}>Inmuebles</a>
              </Button>
              <SavedHeaderLink />
              <PublicThemeToggle />
              {phone ? (
                // En móvil solo el icono: 40 × 40 (px-3), para que el nombre no se corte.
                <Button variant="gold" asChild className="px-3 sm:px-4">
                  <a
                    href={contactHref(tenant?.contactChannel, phone, CONTACT_TEXT)}
                    {...(call ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
                  >
                    <ChannelIcon />
                    <span className="hidden sm:inline">{call ? 'Llámanos' : 'Escríbenos'}</span>
                    <span className="sr-only sm:hidden">
                      {call ? 'Llámanos' : 'Escríbenos por WhatsApp'}
                    </span>
                  </a>
                </Button>
              ) : !tenant ? (
                // Esqueleto: aún no se sabe si hay teléfono; hueco del mismo tamaño del botón.
                <Skeleton className="h-10 w-10 sm:w-32" />
              ) : (
                // Sin teléfono: en móvil, acceso a los inmuebles (desde `sm` ya está "Inmuebles").
                <Button size="icon" variant="gold" asChild className="sm:hidden">
                  <a href={listing}>
                    <Search />
                    <span className="sr-only">Ver inmuebles</span>
                  </a>
                </Button>
              )}
            </nav>
          </div>
        </header>
        <main className="flex-1">{children}</main>
        <footer className="border-t bg-muted/30">
          <div className="mx-auto grid w-full max-w-[100rem] gap-6 px-4 py-10 text-muted-foreground text-sm sm:px-6 lg:px-10">
            {(ps?.address || ps?.contact_email || phone) && (
              <ul className="flex flex-wrap gap-x-6 gap-y-2">
                {ps?.address && (
                  <li className="flex items-center gap-1.5">
                    <MapPin className="size-4" aria-hidden="true" />
                    {ps.address}
                  </li>
                )}
                {ps?.contact_email && (
                  <li>
                    <a
                      href={`mailto:${ps.contact_email}`}
                      className="flex items-center gap-1.5 hover:text-foreground"
                    >
                      <Mail className="size-4" aria-hidden="true" />
                      {ps.contact_email}
                    </a>
                  </li>
                )}
                {phone && (
                  <li>
                    <a
                      href={contactHref(tenant?.contactChannel, phone, CONTACT_TEXT)}
                      {...(call ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
                      className="flex items-center gap-1.5 hover:text-foreground"
                    >
                      <ChannelIcon className="size-4" aria-hidden="true" />
                      {call ? phone : 'WhatsApp'}
                    </a>
                  </li>
                )}
              </ul>
            )}
            <div className="flex flex-col items-center justify-between gap-3 sm:flex-row">
              <span className="text-balance text-center sm:text-left">
                © {new Date().getFullYear()} {shell ? <span data-ssr-text="tenant-name" /> : name} ·{' '}
                <a href="/" className="underline-offset-4 hover:text-foreground hover:underline">
                  Más inmuebles en Bizzgrowth ARM
                </a>
              </span>
              <nav
                aria-label="Documentos legales"
                className="flex flex-wrap justify-center gap-x-4 gap-y-1"
              >
                <a href={LEGAL_DOCUMENTS.terms.path} className="hover:text-foreground">
                  Términos
                </a>
                <a href={LEGAL_DOCUMENTS.privacy.path} className="hover:text-foreground">
                  Datos personales
                </a>
                <a href={LEGAL_DOCUMENTS.notice.path} className="hover:text-foreground">
                  Aviso de privacidad
                </a>
              </nav>
            </div>
          </div>
        </footer>
      </div>
    </TooltipProvider>
  )
}
