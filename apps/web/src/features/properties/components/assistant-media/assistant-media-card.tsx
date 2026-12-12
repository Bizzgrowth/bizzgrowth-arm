import type { PropertyDetail, PropertyMedia } from '@inmobiliaria/contracts'
import { Clapperboard } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { usePermissions } from '@/features/auth/use-permissions'
import { isApiError } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { mediaByUrl } from '../../media'
import { useUpdateProperty } from '../../mutations'
import { AssistantMediaPanel } from './assistant-media-panel'
import { keepOwn, toggleSelection, useAssistantMediaLimit } from './selection'
import { WhatsappToggle } from './whatsapp-toggle'

/**
 * En la ficha de la propiedad: qué fotos y videos puede enviar el asistente por WhatsApp.
 * Quien puede editar propiedades marca, ordena y guarda (solo la selección: no toca el resto de la
 * propiedad); los demás roles la ven en solo lectura.
 */
export function AssistantMediaCard({ property: p }: { property: PropertyDetail }) {
  const { can } = usePermissions()
  const editable = can('properties:write')
  const limit = useAssistantMediaLimit()
  const update = useUpdateProperty(p.id, { silent: true })
  const [draft, setDraft] = useState<string[] | null>(null)
  const [error, setError] = useState<string>()
  const saved = p.assistantMedia
  const value = draft ?? saved
  const dirty = draft !== null && draft.join('\n') !== saved.join('\n')
  const meta = mediaByUrl(p.media)
  const sendable = (url: string) => {
    const m = meta.get(url)
    return !m || (m.status === 'ready' && m.moderation?.status !== 'rejected')
  }
  const candidates = [...p.images, ...p.videos].filter(sendable)

  const change = (next: string[]) => {
    setError(undefined)
    setDraft(keepOwn(next, p.images, p.videos))
  }
  const save = async () => {
    if (!draft) return
    try {
      await update.mutateAsync({ assistantMedia: draft })
      setDraft(null)
      toast.success('Fotos para WhatsApp guardadas')
    } catch (e) {
      const message = isApiError(e) ? e.message : 'No se pudo guardar la selección'
      setError(message)
      toast.error(message)
    }
  }

  return (
    <Card>
      <CardContent className="grid gap-4">
        <AssistantMediaPanel
          title={p.title}
          images={p.images}
          meta={meta}
          value={value}
          onChange={change}
          limit={limit}
          readOnly={!editable}
          disabled={update.isPending}
          error={error}
        />
        {editable && candidates.length > 0 && (
          <div className="grid gap-2">
            <h3 className="font-medium text-sm">
              Marca «WhatsApp» en las que puede enviar{' '}
              <span className="font-normal text-muted-foreground">
                ({candidates.length} en la galería)
              </span>
            </h3>
            <ul
              className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6"
              aria-label="Fotos y videos de la propiedad"
            >
              {candidates.map((url, i) => (
                <Candidate
                  key={url}
                  url={url}
                  media={meta.get(url)}
                  video={p.videos.includes(url)}
                  index={i}
                  position={value.indexOf(url) + 1}
                  full={value.length >= limit.max}
                  max={limit.max}
                  disabled={update.isPending}
                  onToggle={() => change(toggleSelection(value, url, limit.max))}
                />
              ))}
            </ul>
          </div>
        )}
        {editable && dirty && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
            <p className="mr-auto text-muted-foreground text-xs" aria-live="polite">
              Tienes cambios sin guardar en las fotos para WhatsApp.
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => change(saved)}
              disabled={update.isPending}
            >
              Descartar
            </Button>
            <Button type="button" size="sm" onClick={() => void save()} loading={update.isPending}>
              Guardar selección
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function Candidate({
  url,
  media,
  video,
  index,
  position,
  full,
  max,
  disabled,
  onToggle,
}: {
  url: string
  media?: PropertyMedia
  video: boolean
  index: number
  position: number
  full: boolean
  max: number
  disabled?: boolean
  onToggle: () => void
}) {
  const thumb = media?.thumbUrl ?? media?.posterUrl ?? (video ? null : url)
  const name = video ? `el video ${index + 1}` : `la foto ${index + 1}`
  return (
    <li
      className={`relative aspect-[4/3] overflow-hidden rounded-xl border bg-muted transition-shadow ${position ? 'ring-2 ring-success' : ''}`}
    >
      {thumb ? (
        <img
          src={thumb}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
        />
      ) : (
        <span className="grid size-full place-items-center text-muted-foreground">
          <Clapperboard className="size-6" aria-hidden="true" />
        </span>
      )}
      {video && thumb && (
        <Clapperboard
          className="absolute bottom-2 left-2 size-4 text-white drop-shadow"
          aria-hidden="true"
        />
      )}
      <WhatsappToggle choice={{ position, full, max, onToggle }} name={name} disabled={disabled} />
    </li>
  )
}
