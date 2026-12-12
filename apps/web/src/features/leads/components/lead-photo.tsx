import type { LeadListItem } from '@inmobiliaria/contracts'
import { lazy, Suspense, useRef, useState } from 'react'
import { avatarSrc, fullAvatarUrl } from '@/components/shared/contact-avatar/avatar-src'
import { ContactAvatar } from '@/components/shared/contact-avatar/contact-avatar'
import { visibleRect } from '@/components/ui/lightbox/geometry'

/*
 * Foto del contacto en la cabecera del detalle del lead (56 px): la miniatura guardada (la
 * misma de la Bandeja) o sus iniciales. Con foto, clic → el visor del panel con la grande (el
 * mismo de «Info. del contacto»; chunk aparte, solo al abrirlo).
 */

const ProfilePhotoViewer = lazy(() => import('@/features/inbox/components/profile-photo-viewer'))

export function LeadPhoto({ lead, name }: { lead: LeadListItem; name: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  const thumb = avatarSrc(lead.avatarUrl)
  const full = avatarSrc(fullAvatarUrl(lead.avatarUrl))
  if (!thumb || !full) return <ContactAvatar contact={lead} size="xl" />
  return (
    <>
      <button
        ref={ref}
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Ver la foto de perfil de ${name} en grande`}
        aria-haspopup="dialog"
        className="block cursor-zoom-in rounded-full outline-none transition-opacity hover:opacity-85 focus-visible:ring-[3px] focus-visible:ring-ring/40"
      >
        <ContactAvatar contact={lead} size="xl" />
      </button>
      {open && (
        <Suspense fallback={null}>
          <ProfilePhotoViewer
            src={full}
            thumb={thumb}
            name={name}
            onClose={() => setOpen(false)}
            getOriginRect={() => visibleRect(ref.current)}
          />
        </Suspense>
      )}
    </>
  )
}
