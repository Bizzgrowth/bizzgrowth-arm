/*
 * Menú principal del portal: «Inmuebles» y la solicitud para inmobiliarias. Lo pintan la cabecera
 * (enlaces normales desde `lg`) y el menú ☰ (isla `portal-menu`, móvil y tableta). Solo cadenas: va
 * en el HTML estático y en una isla pequeña.
 */

export type PortalNavKey = 'inmuebles'
/** Página en la que se está (marca su enlace con `aria-current`). */
export type PortalPage = 'inmuebles'

interface NavItem {
  key: PortalNavKey
  label: string
}

export const PORTAL_NAV: readonly NavItem[] = [{ key: 'inmuebles', label: 'Inmuebles' }]

/** Destino de cada enlace. */
export function navHref(_item: NavItem, _page: PortalPage | undefined): string {
  return '/'
}

/** Solicitud para inmobiliarias (visible en la cabecera, el menú ☰ y el pie). */
export const PARTNER_PATH = '/publica-con-nosotros'
export const PARTNER_LABEL = 'Publica con nosotros'

/** ¿El enlace es el de la página actual? */
export const isCurrent = (item: NavItem, page: PortalPage | undefined) => item.key === page
