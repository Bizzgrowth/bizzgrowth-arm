import { Outlet } from '@tanstack/react-router'

/**
 * Consola de PLATAFORMA dentro del panel (queja del usuario: "abre otra pantalla
 * diferente"; debe funcionar como los demás módulos). El menú lateral, la cabecera, las migas
 * («Plataforma › Solicitudes») y la cuenta son los del panel (`AppLayout`); el grupo
 * «Plataforma» del menú lleva a cada sección con su contador y su estado activo. Aquí solo
 * va el contenido de la sección; la guarda (superadministrador + 2FA) está en la ruta.
 */
export function PlatformSection() {
  return (
    <div data-platform-console className="contents">
      <Outlet />
    </div>
  )
}
