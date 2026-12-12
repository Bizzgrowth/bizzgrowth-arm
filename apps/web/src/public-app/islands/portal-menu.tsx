import { PortalMenuButton } from '@/features/portal/portal-menu'
import type { PortalPage } from '@/features/portal/portal-nav'
import type { IslandProps } from '../island-names'

const PAGES: readonly PortalPage[] = ['inmuebles']

/** Isla `portal-menu`: menú ☰ de la cabecera pública en móvil y tableta. */
export default function PortalMenuIsland({ overlay, page }: IslandProps) {
  return <PortalMenuButton overlay={overlay === true} page={PAGES.find((p) => p === page)} />
}
