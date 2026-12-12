import type { InboxItem } from '@inmobiliaria/contracts'
import { lazy, Suspense, useRef, useState } from 'react'
import { avatarSrc } from '@/components/shared/contact-avatar/avatar-src'
import { ContactAvatar } from '@/components/shared/contact-avatar/contact-avatar'
import { visibleRect } from '@/components/ui/lightbox/geometry'

/*
 * Foto grande de «Info. del contacto» (112 px, caja fija: sin saltos al llegar). Se pinta
 * al instante la miniatura que ya bajó la lista y encima la grande (guardada por la API o, la
 * primera vez, la que trajo el perfil); clic → el visor del panel en grande (Esc, clic fuera o ×;
 * zoom desde la foto). Sin foto: las iniciales, sin botón.
 */

const ProfilePhotoViewer = lazy(() => import('./profile-photo-viewer'))

export function ProfilePhoto({
  item,
  name,
  picture,
}: {
  item: InboxItem
  name: string
  /** Foto grande del perfil (`picture`); null mientras carga o si no hay. */
  picture: string | null | undefined
}) {
  const thumb = avatarSrc(item.lead.avatarUrl)
  const full = avatarSrc(picture)
  const [failed, setFailed] = useState<string[]>([])
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  const usable = (src: string | null): src is string => !!src && !failed.includes(src)
  const fail = (src: string) => () => setFailed((f) => [...f, src])
  const large = usable(full) ? full : usable(thumb) ? thumb : null

  if (!large) {
    return (
      <span className="flex size-28 items-center justify-center">
        <span className="scale-[2.2]">
          <ContactAvatar contact={item.lead} size="lg" />
        </span>
      </span>
    )
  }
  return (
    <>
      <button
        ref={ref}
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Ver la foto de perfil de ${name} en grande`}
        aria-haspopup="dialog"
        className="relative size-28 cursor-zoom-in rounded-full shadow-sm outline-none transition-opacity hover:opacity-85 focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        {usable(thumb) && thumb !== large && (
          <img
            src={thumb}
            alt=""
            aria-hidden="true"
            width={112}
            height={112}
            decoding="async"
            onError={fail(thumb)}
            className="absolute inset-0 size-full rounded-full object-cover"
          />
        )}
        <img
          src={large}
          alt={`Foto de perfil de ${name}`}
          width={112}
          height={112}
          decoding="async"
          data-lightbox-photo
          onError={fail(large)}
          className="absolute inset-0 size-full rounded-full object-cover"
        />
      </button>
      {open && (
        <Suspense fallback={null}>
          <ProfilePhotoViewer
            src={large}
            thumb={usable(thumb) ? thumb : null}
            name={name}
            onClose={() => setOpen(false)}
            getOriginRect={() => visibleRect(ref.current)}
          />
        </Suspense>
      )}
    </>
  )
}
