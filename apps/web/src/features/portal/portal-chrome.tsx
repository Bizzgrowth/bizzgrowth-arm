import { LEGAL_DOCUMENT_KEYS, LEGAL_DOCUMENTS } from '@inmobiliaria/contracts/legal'
import { Building2 } from 'lucide-react'
import { BrandLogo } from '@/components/brand'
import { buttonVariants } from '@/components/ui/button'
import { PublicThemeToggle } from '@/features/public/public-theme-toggle'
import { SavedHeaderLink } from '@/features/saved/saved-link'
import { cn } from '@/lib/utils'
import { PortalMenu } from './portal-menu'
import {
  isCurrent,
  navHref,
  PARTNER_LABEL,
  PARTNER_PATH,
  PORTAL_NAV,
  type PortalPage,
} from './portal-nav'

/*
 * Cabecera y pie de las páginas del portal. Enlaces normales (`<a href>`): las páginas
 * públicas son documentos independientes (pre-renderizados o servidos por la API) y la entrada
 * pública no lleva el router del panel.
 */

/**
 * Cabecera del portal: marca, menú (Inmuebles; desde `lg` en línea, antes en el menú ☰), "Guardados" y tema. NADA del panel
 * ni de acceso (el equipo entra escribiendo `/login`). `overlay`: transparente y en blanco sobre
 * la foto del inicio; si no, sólida y fija.
 */
export function PortalHeader({ overlay = false, page }: { overlay?: boolean; page?: PortalPage }) {
  return (
    <header
      className={cn(
        'z-30 w-full',
        overlay
          ? 'absolute inset-x-0 top-0 text-white'
          : 'sticky top-0 border-b bg-background/85 backdrop-blur-lg',
      )}
    >
      <div className="mx-auto flex h-16 w-full max-w-[100rem] items-center gap-2 px-4 sm:h-20 sm:px-6 lg:px-10">
        <a
          href="/"
          className="flex min-w-0 shrink-0 items-center gap-2.5 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
          aria-label="Bizzgrowth ARM, ir al inicio"
        >
          {/* Logotipo del sistema de marca (components/brand); en blanco sobre la foto. */}
          <BrandLogo size="sm" variant={overlay ? 'white' : 'color'} />
        </a>
        <nav aria-label="Principal" className="ml-6 hidden items-center gap-1 lg:flex">
          {PORTAL_NAV.map((item) => {
            const current = isCurrent(item, page)
            return (
              <a
                key={item.key}
                href={navHref(item, page)}
                aria-current={current ? 'page' : undefined}
                className={cn(
                  'relative flex h-10 items-center rounded-lg px-3 font-medium text-sm outline-none transition-colors focus-visible:ring-[3px]',
                  "after:absolute after:inset-x-3 after:bottom-1 after:h-0.5 after:scale-x-0 after:rounded-full after:transition-transform after:duration-300 after:ease-(--ease-out-expo) after:content-[''] hover:after:scale-x-100",
                  current && 'after:scale-x-100',
                  overlay
                    ? 'text-white/85 after:bg-white hover:text-white focus-visible:ring-white/60'
                    : 'text-muted-foreground after:bg-foreground hover:text-foreground focus-visible:ring-ring/30',
                  current && (overlay ? 'text-white' : 'text-foreground'),
                )}
              >
                {item.label}
              </a>
            )
          })}
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <SavedHeaderLink overlay={overlay} compact />
          <PublicThemeToggle
            className={overlay ? 'text-white hover:bg-white/15 hover:text-white' : undefined}
          />
          {/* Inmobiliarias que quieren publicar. Desde `lg` (en el menú ☰ antes); entre 1024 y
              1279 px el texto se acorta para no apretar el menú (el nombre accesible es completo). */}
          <a
            href={PARTNER_PATH}
            aria-label={PARTNER_LABEL}
            className={cn(
              buttonVariants({ size: 'sm', variant: overlay ? 'ghost' : 'outline' }),
              'ml-1 hidden h-9 lg:inline-flex',
              overlay &&
                'border border-white/25 bg-white/10 text-white backdrop-blur-md hover:bg-white/20 hover:text-white',
            )}
          >
            <Building2 aria-hidden="true" />
            <span className="xl:hidden">Publica</span>
            <span className="hidden xl:inline">{PARTNER_LABEL}</span>
          </a>
          <PortalMenu overlay={overlay} page={page} />
        </div>
      </div>
    </header>
  )
}

const footerLink = 'rounded hover:text-white focus-visible:outline-2 focus-visible:outline-white'

/** Pie del portal: marca, solicitud de inmobiliarias y los legales (sin panel ni planes). */
export function PortalFooter() {
  return (
    <footer className="bg-[oklch(0.22_0.035_258)] text-white/75">
      <div className="mx-auto grid w-full max-w-[100rem] gap-10 px-4 pt-14 pb-10 sm:grid-cols-2 sm:px-6 lg:grid-cols-[1.4fr_1fr_1fr] lg:px-10 lg:pt-20">
        <div className="grid max-w-md content-start gap-4 sm:col-span-2 lg:col-span-1">
          <BrandLogo size="sm" variant="white" />
          <p className="font-serif text-white/85 text-xl leading-snug">
            Apartamentos, casas, oficinas, locales, bodegas y lotes en venta y arriendo en Colombia.
          </p>
          <p className="text-sm">
            Pregunta por WhatsApp desde cada inmueble y agenda tu visita con un asesor.
          </p>
        </div>
        <nav aria-label="Plataforma" className="grid content-start gap-3">
          <p className="font-medium text-sm text-white">Plataforma</p>
          <ul className="grid gap-2 text-sm">
            <li>
              <a href={PARTNER_PATH} className={cn(footerLink, 'font-medium text-white')}>
                ¿Eres inmobiliaria? {PARTNER_LABEL}
              </a>
            </li>
          </ul>
        </nav>
        <nav aria-label="Información legal" className="grid content-start gap-3">
          <p className="font-medium text-sm text-white">Información</p>
          <ul className="grid gap-2 text-sm">
            {/* Todos los documentos legales (fuente única: LEGAL_DOCUMENTS de contracts). */}
            {LEGAL_DOCUMENT_KEYS.map((key) => (
              <li key={key}>
                <a href={LEGAL_DOCUMENTS[key].path} className={footerLink}>
                  {LEGAL_DOCUMENTS[key].shortTitle}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <div className="border-white/10 border-t">
        <p className="mx-auto w-full max-w-[100rem] px-4 py-5 text-white/55 text-xs sm:px-6 lg:px-10">
          © {new Date().getFullYear()} Bizzgrowth ARM. Precios y disponibilidad sujetos a cambios:
          confírmalos con el asesor de cada inmueble.
        </p>
      </div>
    </footer>
  )
}
