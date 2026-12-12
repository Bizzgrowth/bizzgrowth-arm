import type { Attachment, ContactProfile, ProfileAttachmentTab } from '@inmobiliaria/contracts'
import { useInfiniteQuery } from '@tanstack/react-query'
import { ExternalLink, FileText, Film, Headphones, ImageOff, Link2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { API_BASE } from '@/lib/env'
import { listTime } from '../labels'
import { attachmentsQuery } from '../tools-api'

/*
 * Pestañas Multimedia / Documentos / Enlaces del perfil: lo enviado y recibido en esta
 * conversación, por páginas ("Ver más"). Las URLs de la multimedia guardada por el pipeline son
 * del almacenamiento propio (`/media/…`, servido por la API con la sesión); cuando sume
 * metadatos (nombre, tamaño, duración) se muestran aquí sin cambiar la consulta.
 */

const TABS: { kind: ProfileAttachmentTab; label: string; count: keyof ContactProfile['counts'] }[] =
  [
    { kind: 'media', label: 'Multimedia', count: 'media' },
    { kind: 'documents', label: 'Documentos', count: 'documents' },
    { kind: 'links', label: 'Enlaces', count: 'links' },
  ]

/** URL servible de una multimedia guardada (adaptador simple mientras integra la suya). */
export function mediaSrc(url: string | null): string | null {
  if (!url) return null
  if (/^https?:\/\//i.test(url) || url.startsWith(`${API_BASE}/`)) return url
  if (url.startsWith('/media/')) return `${API_BASE}${url}`
  return url.startsWith('/') && !url.startsWith('//') ? url : null
}

function Empty({ text }: { text: string }) {
  return <p className="py-8 text-center text-muted-foreground text-sm">{text}</p>
}

function MediaGrid({ items }: { items: Attachment[] }) {
  return (
    <ul className="grid grid-cols-3 gap-1.5">
      {items.map((a) => {
        const src = mediaSrc(a.mediaUrl)
        return (
          <li key={a.messageId} className="aspect-square overflow-hidden rounded-lg bg-muted">
            {src && a.mediaType === 'image' ? (
              <a href={src} target="_blank" rel="noreferrer" title={a.text || 'Foto'}>
                <img
                  src={src}
                  alt={a.text || 'Foto de la conversación'}
                  loading="lazy"
                  decoding="async"
                  className="size-full object-cover transition-transform duration-300 hover:scale-105"
                />
              </a>
            ) : (
              <span className="flex size-full flex-col items-center justify-center gap-1 text-muted-foreground text-xs">
                {a.mediaType === 'video' ? (
                  <Film className="size-5" />
                ) : (
                  <ImageOff className="size-5" />
                )}
                {a.mediaType === 'video' ? 'Video' : 'No disponible'}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function DocList({ items }: { items: Attachment[] }) {
  return (
    <ul className="grid gap-1">
      {items.map((a) => {
        const src = mediaSrc(a.mediaUrl)
        const Icon = a.mediaType === 'audio' ? Headphones : FileText
        const name = a.text.replace(/^\[[^\]]*:\s*/, '').replace(/\]$/, '') || 'Documento'
        return (
          <li key={a.messageId}>
            <a
              href={src ?? undefined}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <span className="grid min-w-0 flex-1">
                <span className="truncate">
                  {a.mediaType === 'audio' ? 'Nota de voz o audio' : name}
                </span>
                <span className="text-muted-foreground text-xs">{listTime(a.at)}</span>
              </span>
            </a>
          </li>
        )
      })}
    </ul>
  )
}

function LinkList({ items }: { items: Attachment[] }) {
  return (
    <ul className="grid gap-1">
      {items.flatMap((a) =>
        a.urls.map((url) => (
          <li key={`${a.messageId}-${url}`}>
            <a
              href={url}
              target="_blank"
              rel="noreferrer noopener"
              className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <Link2 className="size-4" aria-hidden="true" />
              </span>
              <span className="grid min-w-0 flex-1">
                <span className="truncate text-primary">{url.replace(/^https?:\/\//, '')}</span>
                <span className="text-muted-foreground text-xs">{listTime(a.at)}</span>
              </span>
              <ExternalLink
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </a>
          </li>
        )),
      )}
    </ul>
  )
}

function KindPane({ id, kind }: { id: string; kind: ProfileAttachmentTab }) {
  const q = useInfiniteQuery(attachmentsQuery(id, kind))
  const items = q.data?.pages.flatMap((p) => p.items) ?? []
  if (q.isPending) {
    return (
      <div className="grid grid-cols-3 gap-1.5" aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: esqueleto estático
          <Skeleton key={i} className="aspect-square rounded-lg" />
        ))}
      </div>
    )
  }
  if (q.isError) return <Empty text="No se pudo cargar. Intenta de nuevo." />
  if (items.length === 0) {
    const what =
      kind === 'media' ? 'fotos ni videos' : kind === 'documents' ? 'documentos' : 'enlaces'
    return <Empty text={`Aún no hay ${what} en este chat.`} />
  }
  return (
    <div className="grid gap-3">
      {kind === 'media' ? (
        <MediaGrid items={items} />
      ) : kind === 'documents' ? (
        <DocList items={items} />
      ) : (
        <LinkList items={items} />
      )}
      {q.hasNextPage && (
        <Button
          variant="ghost"
          size="sm"
          className="justify-self-center"
          disabled={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          {q.isFetchingNextPage ? 'Cargando…' : 'Ver más'}
        </Button>
      )}
    </div>
  )
}

export function ContactAttachments({
  conversationId,
  counts,
}: {
  conversationId: string
  counts: ContactProfile['counts'] | undefined
}) {
  const [tab, setTab] = useState<ProfileAttachmentTab>('media')
  return (
    <Tabs
      value={tab}
      onValueChange={(v) => setTab(v as ProfileAttachmentTab)}
      variant="underline"
      className="gap-3"
    >
      <TabsList className="w-full">
        {TABS.map((t) => (
          <TabsTrigger key={t.kind} value={t.kind} className="flex-1 px-2 text-[0.8125rem]">
            {t.label}
            {counts && counts[t.count] > 0 && (
              <span className="text-muted-foreground text-xs tabular-nums">{counts[t.count]}</span>
            )}
          </TabsTrigger>
        ))}
      </TabsList>
      {TABS.map((t) => (
        <TabsContent key={t.kind} value={t.kind}>
          {tab === t.kind && <KindPane id={conversationId} kind={t.kind} />}
        </TabsContent>
      ))}
    </Tabs>
  )
}
