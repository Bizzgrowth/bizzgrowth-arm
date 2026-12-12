import type {
  Message,
  MessageContact,
  MessageLocation,
  MessageMedia,
} from '@inmobiliaria/contracts'
import {
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  FileSpreadsheet,
  FileText,
  FileType2,
  ImageOff,
  MapPin,
  Presentation,
  UserRound,
} from 'lucide-react'
import { useState } from 'react'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { useInboxSettings, useThreadActions, type ViewerItem } from './context'
import { displayImageUrl, documentFamily, extensionOf, fileSize } from './format'

/*
 * Cuerpos de las burbujas por tipo. Nada del cliente se pinta como HTML: texto escapado
 * por React, imágenes en <img> (nunca SVG: un SVG llega como documento) y documentos como
 * tarjeta con descarga. Las fotos se cargan solas según Configuración › Bandeja.
 */

/** Elemento del visor para una foto o video (las URL web, no el HEIC/MOV original). */
export function viewerItemOf(m: Message): ViewerItem | null {
  const media = m.media
  if (!media) return null
  if (m.kind === 'video') {
    return {
      kind: 'video',
      src: media.playUrl ?? media.url,
      poster: media.posterUrl,
      aspect: media.width && media.height ? media.width / media.height : null,
    }
  }
  const src = displayImageUrl(media, 'full')
  return src ? { kind: 'image', src, thumb: media.thumbUrl } : null
}

export function ImageBody({ msg, media }: { msg: Message; media: MessageMedia }) {
  const settings = useInboxSettings()
  const actions = useThreadActions()
  const [load, setLoad] = useState(settings.auto_load_images)
  const thumb = displayImageUrl(media, 'thumb')
  const ratio = media.width && media.height ? media.width / media.height : 4 / 3
  const box = 'relative block w-[min(18rem,64vw)] overflow-hidden rounded-xl bg-muted'
  if (!thumb) {
    return (
      <div
        className={cn(box, 'grid aspect-[4/3] place-items-center text-muted-foreground text-xs')}
      >
        {media.status === 'failed' ? (
          <span className="flex items-center gap-1.5">
            <ImageOff className="size-4" /> No se pudo preparar la foto
          </span>
        ) : (
          <span className="animate-pulse">Preparando vista previa…</span>
        )}
      </div>
    )
  }
  if (!load) {
    return (
      <button
        type="button"
        onClick={() => setLoad(true)}
        className={cn(box, 'grid aspect-[4/3] place-items-center text-sm font-medium')}
      >
        <span className="rounded-full bg-background/85 px-3 py-1.5 shadow-sm">
          Ver foto {media.size ? `· ${fileSize(media.size)}` : ''}
        </span>
      </button>
    )
  }
  const item = viewerItemOf(msg)
  return (
    <button
      type="button"
      className={cn(box, 'group outline-none focus-visible:ring-2 focus-visible:ring-ring/60')}
      style={{ aspectRatio: String(Math.min(Math.max(ratio, 0.6), 1.8)) }}
      onClick={() => item && actions?.openViewer([item], 0)}
      aria-label="Ampliar foto"
    >
      <img
        src={thumb}
        alt={media.caption ?? 'Foto'}
        loading="lazy"
        decoding="async"
        className="size-full object-cover transition duration-300 group-hover:scale-105"
      />
    </button>
  )
}

export function StickerBody({ media }: { media: MessageMedia }) {
  const src = displayImageUrl(media, 'full') ?? media.url
  return (
    <img
      src={src}
      alt="Sticker"
      loading="lazy"
      decoding="async"
      className="size-36 object-contain drop-shadow-sm"
    />
  )
}

// Colores del tema (sin paletas nuevas: el CSS del panel tiene presupuesto).
const FAMILY = {
  pdf: { icon: FileType2, tone: 'bg-destructive/12 text-destructive' },
  sheet: { icon: FileSpreadsheet, tone: 'bg-success/12 text-success' },
  doc: { icon: FileText, tone: 'bg-info/12 text-info' },
  slides: { icon: Presentation, tone: 'bg-warning/12 text-warning-foreground dark:text-warning' },
  zip: { icon: FileArchive, tone: 'bg-warning/12 text-warning-foreground dark:text-warning' },
  text: { icon: FileText, tone: 'bg-muted text-muted-foreground' },
  other: { icon: FileText, tone: 'bg-muted text-muted-foreground' },
} as const

export function DocumentCard({ media, mine }: { media: MessageMedia; mine: boolean }) {
  const family = documentFamily(media)
  const { icon: Icon, tone } = FAMILY[family]
  const name = media.name ?? `Documento.${extensionOf(media).toLowerCase()}`
  const pdf = family === 'pdf'
  return (
    <div
      className={cn(
        'flex w-[min(18rem,64vw)] items-center gap-3 rounded-xl p-2.5',
        mine ? 'bg-primary-foreground/12' : 'bg-muted/70',
      )}
    >
      <span className={cn('grid size-11 shrink-0 place-items-center rounded-lg', tone)}>
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <div className="grid min-w-0 flex-1">
        <span className="truncate font-medium text-sm" title={name}>
          {name}
        </span>
        <span
          className={cn(
            'text-[0.6875rem]',
            mine ? 'text-primary-foreground/75' : 'text-muted-foreground',
          )}
        >
          {extensionOf(media)}
          {media.size ? ` · ${fileSize(media.size)}` : ''}
        </span>
      </div>
      {pdf && (
        <a
          href={media.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Abrir ${name}`}
          title="Ver"
          className="grid size-8 place-items-center rounded-full transition hover:bg-black/5 dark:hover:bg-white/10"
        >
          <ExternalLink className="size-4" />
        </a>
      )}
      <a
        href={media.url}
        download={name}
        aria-label={`Descargar ${name}`}
        title="Descargar"
        className="grid size-8 place-items-center rounded-full transition hover:bg-black/5 dark:hover:bg-white/10"
      >
        <Download className="size-4" />
      </a>
    </div>
  )
}

export function LocationCard({ location, mine }: { location: MessageLocation; mine: boolean }) {
  const { latitude: lat, longitude: lng } = location
  const osm = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`
  const google = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
  return (
    <div
      className={cn(
        'w-[min(18rem,64vw)] overflow-hidden rounded-xl',
        mine ? 'bg-primary-foreground/12' : 'bg-muted/70',
      )}
    >
      <a
        href={google}
        target="_blank"
        rel="noopener noreferrer"
        className="relative grid h-28 place-items-center"
        style={{
          background:
            'radial-gradient(circle at 30% 40%, color-mix(in oklab, var(--color-success) 25%, transparent), transparent 60%), linear-gradient(135deg, color-mix(in oklab, var(--color-primary) 18%, transparent), transparent)',
        }}
        aria-label="Abrir la ubicación en el mapa"
      >
        <span
          className="absolute inset-0 opacity-60"
          style={{
            backgroundImage:
              'linear-gradient(transparent 23px, color-mix(in oklab, currentColor 8%, transparent) 24px), linear-gradient(90deg, transparent 23px, color-mix(in oklab, currentColor 8%, transparent) 24px)',
            backgroundSize: '24px 24px',
          }}
        />
        <MapPin
          className="relative size-9 fill-destructive text-background drop-shadow"
          aria-hidden="true"
        />
      </a>
      <div className="grid gap-0.5 p-2.5">
        <span className="truncate font-medium text-sm">
          {location.name ?? 'Ubicación compartida'}
        </span>
        {location.address && (
          <span
            className={cn(
              'truncate text-xs',
              mine ? 'text-primary-foreground/80' : 'text-muted-foreground',
            )}
          >
            {location.address}
          </span>
        )}
        <span className="mt-1 flex gap-3 text-xs font-medium">
          <a href={google} target="_blank" rel="noopener noreferrer" className="hover:underline">
            Google Maps
          </a>
          <a href={osm} target="_blank" rel="noopener noreferrer" className="hover:underline">
            OpenStreetMap
          </a>
        </span>
      </div>
    </div>
  )
}

export function ContactCards({ contacts, mine }: { contacts: MessageContact[]; mine: boolean }) {
  const copy = (phone: string) =>
    navigator.clipboard?.writeText(phone).then(
      () => toast.success('Número copiado'),
      () => toast.error('No se pudo copiar'),
    )
  return (
    <div className="grid w-[min(18rem,64vw)] gap-1.5">
      {contacts.map((c, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: contactos de un mismo mensaje, sin id
          key={i}
          className={cn(
            'flex items-center gap-3 rounded-xl p-2.5',
            mine ? 'bg-primary-foreground/12' : 'bg-muted/70',
          )}
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
            <UserRound className="size-5" aria-hidden="true" />
          </span>
          <div className="grid min-w-0 flex-1">
            <span className="truncate font-medium text-sm">{c.name}</span>
            {c.phones.map((p) => (
              <span key={p} className="flex items-center gap-1 text-xs tabular-nums">
                <span className="truncate">{p}</span>
                <button
                  type="button"
                  onClick={() => void copy(p)}
                  aria-label={`Copiar ${p}`}
                  className="grid size-5 place-items-center rounded hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <Copy className="size-3" />
                </button>
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
