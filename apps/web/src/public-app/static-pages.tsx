import { type PublicTenant, publicSettingsSchema } from '@inmobiliaria/contracts'
import { PUBLIC_SHELL_FILES, PUBLIC_SHELL_SLUG } from '@inmobiliaria/contracts/seo'
import type { ReactNode } from 'react'
import { PartnerPage } from '@/features/portal/partner-page'
import { PortalStaticPage } from '@/features/portal/portal-page'
import {
  PARTNER_DESCRIPTION,
  PARTNER_TITLE,
  PORTAL_DESCRIPTION,
  portalTitle,
} from '@/features/portal/seo'
import {
  NOTICE_DESCRIPTION,
  NOTICE_TITLE,
  PRIVACY_DESCRIPTION,
  PRIVACY_TITLE,
  TERMS_DESCRIPTION,
  TERMS_TITLE,
  TRANSMISSION_DESCRIPTION,
  TRANSMISSION_TITLE,
} from '@/features/public/legal-seo'
import { NoticePage } from '@/features/public/notice-page'
import { PrivacyPage } from '@/features/public/privacy-page'
import { PublicLayout } from '@/features/public/public-layout'
import { TermsPage } from '@/features/public/terms-page'
import { TransmissionPage } from '@/features/public/transmission-page'
import { CatalogHero } from '@/features/public-catalog/catalog-hero'
import { DetailSkeleton } from '@/features/public-catalog/property-detail-page'
import { SavedStaticPage } from '@/features/saved/saved-page'
import { SAVED_DESCRIPTION, SAVED_TITLE } from '@/features/saved/seo'

/*
 * Páginas que el BUILD convierte en HTML (solo las importa `src/prerender.tsx`, nunca el
 * navegador: aquí sí puede usarse Zod).
 *  - Estáticas con islas: portal, "Publica con nosotros" y legales.
 *  - Esqueletos de las páginas dinámicas (`PUBLIC_SHELL_FILES`): la API los completa por petición.
 */

export interface StaticPage {
  title?: string
  description?: string
  /** Esqueleto de página dinámica (no se hidrata: React lo reemplaza). */
  shell?: 'catalog' | 'property'
  element: () => ReactNode
}

const shellTenant: PublicTenant = {
  name: '',
  slug: PUBLIC_SHELL_SLUG,
  logoUrl: null,
  contactPhone: null,
  contactChannel: null,
  publicSettings: publicSettingsSchema.parse({}),
}

const noop = () => {}

export const STATIC_PAGES: Record<string, StaticPage> = {
  '/': {
    title: portalTitle({}),
    description: PORTAL_DESCRIPTION,
    element: () => <PortalStaticPage />,
  },
  '/publica-con-nosotros': {
    title: PARTNER_TITLE,
    description: PARTNER_DESCRIPTION,
    element: () => <PartnerPage />,
  },
  '/terms': { title: TERMS_TITLE, description: TERMS_DESCRIPTION, element: () => <TermsPage /> },
  '/privacy': {
    title: PRIVACY_TITLE,
    description: PRIVACY_DESCRIPTION,
    element: () => <PrivacyPage />,
  },
  '/aviso-de-privacidad': {
    title: NOTICE_TITLE,
    description: NOTICE_DESCRIPTION,
    element: () => <NoticePage />,
  },
  '/transmision-de-datos': {
    title: TRANSMISSION_TITLE,
    description: TRANSMISSION_DESCRIPTION,
    element: () => <TransmissionPage />,
  },
  '/guardados': {
    title: SAVED_TITLE,
    description: SAVED_DESCRIPTION,
    element: () => <SavedStaticPage />,
  },
  [`/${PUBLIC_SHELL_FILES.catalog}`]: {
    shell: 'catalog',
    element: () => (
      <PublicLayout slug={PUBLIC_SHELL_SLUG} shell>
        <CatalogHero
          slug={PUBLIC_SHELL_SLUG}
          tenant={shellTenant}
          query={undefined}
          onSearch={noop}
          shell
        />
        {/* El listado lo pinta React; el alto reservado evita que el pie aparezca y salte. */}
        <div className="min-h-dvh" aria-hidden="true" />
      </PublicLayout>
    ),
  },
  [`/${PUBLIC_SHELL_FILES.property}`]: {
    shell: 'property',
    element: () => (
      <PublicLayout slug={PUBLIC_SHELL_SLUG} shell>
        <DetailSkeleton />
      </PublicLayout>
    ),
  },
}
