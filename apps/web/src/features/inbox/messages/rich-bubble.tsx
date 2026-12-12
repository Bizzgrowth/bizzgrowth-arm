import type { LeadChannel, Message } from '@inmobiliaria/contracts'
import { m } from 'motion/react'
import { memo, type ReactNode, useState } from 'react'
import { TurnTrace } from '@/components/shared/assistant-activity/turn-trace'
import { CHANNEL_LABEL } from '@/features/channels/channel-icon'
import { InternalNote } from '@/features/leads/components/internal-note'
import { formatTime } from '@/features/properties/format'
import { cn } from '@/lib/utils'
import { ParticipantAvatar } from '../groups/group-avatar'
import { CopilotMark, GroupAuthorLine } from '../groups/group-bubble'
import { AiUnderstood } from './ai-understood'
import { AlbumGrid } from './album-grid'
import { ContactCards, DocumentCard, ImageBody, LocationCard, StickerBody } from './bubble-media'
import {
  AutomaticTag,
  ForwardedTag,
  LinkPreviewCard,
  MetaRow,
  Quote,
  Reactions,
} from './bubble-parts'
import { useThreadActions } from './context'
import { ChoiceTag, MenuChips } from './interactive-bubble'
import { MessageActions } from './message-menu'
import { FailedRow, HiddenMarker, RemovedMarker, WithheldBody } from './trace-parts'
import './trace.css'
import { VideoCard } from './video-card'
import { VoiceMessage } from './voice-message'

/*
 * Burbuja de la Bandeja, con la misma lectura que WhatsApp: cita, contenido por tipo
 * (foto, sticker, audio/nota de voz, video, documento, ubicación, contacto, enlace), pie de foto,
 * hora, editado, ✓✓ y reacciones; menú del chevrón, clic derecho, pulsación larga y teclado.
 * lo eliminado SIGUE visible con su etiqueta y hora; lo oculto «para mí» es
 * una marca que se expande (el admin lo restaura); «Editado» muestra el historial; lo no
 * entregado ofrece «Reintentar»; con la selección activa, tocar marca el mensaje.
 */

const shell = (mine: boolean, bare: boolean, muted = false) =>
  cn(
    'group/bubble relative max-w-[82%] text-sm shadow-xs sm:max-w-[70%]',
    bare
      ? 'bg-transparent shadow-none'
      : muted
        ? 'rounded-2xl border border-dashed bg-muted/40 px-2.5 py-1.5 text-muted-foreground shadow-none'
        : mine
          ? 'rounded-2xl rounded-br-md bg-primary px-2.5 py-1.5 text-primary-foreground'
          : 'rounded-2xl rounded-bl-md border bg-card px-2.5 py-1.5 text-card-foreground',
  )

function Body({ msg, mine }: { msg: Message; mine: boolean }) {
  const media = msg.media
  const caption = media?.caption
  const text = (t: string | null | undefined) =>
    t ? <p className="whitespace-pre-wrap break-words px-0.5">{t}</p> : null
  // Lo que el Empleado IA entendió de la foto o el documento (solo equipo).
  const understood = (t: string | null | undefined) =>
    t ? <AiUnderstood label="Lo que entendió el Empleado IA" text={t} mine={mine} /> : null
  switch (msg.kind) {
    case 'image':
      return media ? (
        <div className="grid gap-1">
          <ImageBody msg={msg} media={media} />
          {text(caption)}
          {understood(media.aiSummary)}
        </div>
      ) : (
        text(msg.content)
      )
    case 'sticker':
      return media ? <StickerBody media={media} /> : text(msg.content)
    case 'voice':
    case 'audio':
      return media ? <VoiceMessage media={media} mine={mine} /> : text(msg.content)
    case 'video':
      return media ? (
        <div className="grid gap-1">
          <VideoCard msg={msg} media={media} />
          {text(caption)}
        </div>
      ) : (
        text(msg.content)
      )
    case 'document':
      return media ? (
        <div className="grid gap-1">
          <DocumentCard media={media} mine={mine} />
          {text(caption)}
          {understood(media.aiSummary)}
        </div>
      ) : (
        text(msg.content)
      )
    case 'location':
      return msg.location ? <LocationCard location={msg.location} mine={mine} /> : text(msg.content)
    case 'contact':
      return msg.contacts?.length ? (
        <ContactCards contacts={msg.contacts} mine={mine} />
      ) : (
        text(msg.content)
      )
    case 'unsupported':
      return (
        <p className="italic opacity-80">
          Este tipo de mensaje no se puede mostrar aquí. Ábrelo en el teléfono.
        </p>
      )
    default:
      return (
        <>
          <LinkPreviewCard msg={msg} mine={mine} />
          {text(msg.content)}
        </>
      )
  }
}

function Shell({
  msg,
  mine,
  animate,
  bare,
  muted,
  children,
}: {
  msg: Message
  mine: boolean
  animate: boolean
  bare?: boolean
  /** Mensaje eliminado visto para consulta: sin el color de la burbuja. */
  muted?: boolean
  children: ReactNode
}) {
  const ctx = useThreadActions()
  const pending = msg.id.startsWith('pending-')
  const selecting = !!ctx && ctx.selection.ids.size > 0
  const selected = !!ctx?.selection.ids.has(msg.id)
  return (
    <m.div
      initial={animate ? { opacity: 0, y: 8, scale: 0.98 } : false}
      animate={{ opacity: pending ? 0.7 : 1, y: 0, scale: 1 }}
      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
      className={cn('relative flex flex-col', mine ? 'items-end' : 'items-start')}
      data-message-id={msg.id}
      data-selected={selected ? '' : undefined}
    >
      {selecting && (
        <input
          type="checkbox"
          className="msg-check"
          checked={selected}
          aria-label={selected ? 'Quitar de la selección' : 'Seleccionar mensaje'}
          onChange={() => ctx?.selection.toggle(msg)}
        />
      )}
      {/* Lo que pensó el Empleado IA va ARRIBA de su respuesta (como los chats de IA). */}
      {mine && msg.assistantTrace && (
        <TurnTrace trace={msg.assistantTrace} align="end" className="mb-0.5" />
      )}
      <MessageActions msg={msg} mine={mine}>
        {(chevron) => (
          <div
            className={shell(mine, !!bare, !!muted)}
            // Con la selección activa, tocar la burbuja la marca (como WhatsApp).
            onClickCapture={
              selecting
                ? (e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    ctx?.selection.toggle(msg)
                  }
                : undefined
            }
          >
            {chevron && <div className="absolute top-1 right-1 z-10">{chevron}</div>}
            {children}
          </div>
        )}
      </MessageActions>
      {!muted && <Reactions list={msg.reactions} mine={mine} />}
      {mine && <FailedRow msg={msg} />}
      {/* Bajo el mensaje del CLIENTE, por qué el Empleado IA no respondió (plegado). */}
      {!mine && msg.assistantTrace && (
        <TurnTrace trace={msg.assistantTrace} align="start" className="mt-0.5" />
      )}
    </m.div>
  )
}

/**
 * En un GRUPO, el mensaje de un participante lleva sus iniciales a la izquierda (la primera
 * de una seguidilla del mismo autor; las demás dejan el hueco) y, debajo, la marca del copiloto.
 */
function GroupFrame({
  msg,
  mine,
  continued,
  children,
}: {
  msg: Message
  mine: boolean
  continued: boolean
  children: ReactNode
}) {
  const a = msg.groupAuthor
  if (!a) return children
  // Rejilla que ESTIRA la burbuja al ancho de la fila (su `max-w-[82%]` se mide contra ella).
  const body = (
    <div className="grid min-w-0">
      {children}
      <CopilotMark msg={msg} mine={mine} />
    </div>
  )
  if (mine) return body
  return (
    <div className="flex items-start gap-1.5">
      {continued ? (
        <span className="w-7 shrink-0" aria-hidden="true" />
      ) : (
        <ParticipantAvatar name={a.name} phone={a.phone} colorKey={a.key} className="mt-0.5" />
      )}
      <div className="min-w-0 flex-1">{body}</div>
    </div>
  )
}

export const RichBubble = memo(function RichBubble({
  msg,
  channel,
  animate,
  continued = false,
}: {
  msg: Message
  channel: LeadChannel
  animate: boolean
  /** Mismo autor que el mensaje anterior de un grupo (sin repetir nombre ni avatar). */
  continued?: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  // Nota interna (pausa del antiabuso, aviso no entregado…): nunca la ve el cliente.
  if (msg.role === 'system') return <InternalNote msg={msg} />
  const mine = msg.role === 'assistant'
  const pending = msg.id.startsWith('pending-')
  const time = pending ? 'Enviando…' : formatTime(msg.createdAt)
  const removed = !!msg.deletedAt
  const sticker = msg.kind === 'sticker' && !removed && !msg.contentWithheld

  // Oculto «para mí» → marca discreta que se expande (el contenido no se pierde).
  // Eliminado para todos → la misma fila apagada («Ver» muestra el original atenuado).
  if ((msg.hiddenAt || removed) && !expanded) {
    return (
      <div data-message-id={msg.id}>
        {msg.hiddenAt ? (
          <HiddenMarker msg={msg} mine={mine} open={false} onToggle={() => setExpanded(true)} />
        ) : (
          <RemovedMarker msg={msg} mine={mine} open={false} onToggle={() => setExpanded(true)} />
        )}
      </div>
    )
  }

  const bubble = (
    <Shell msg={msg} mine={mine} animate={animate} bare={sticker} muted={removed}>
      {!continued && <GroupAuthorLine msg={msg} mine={mine} />}
      {msg.humanViaProvider && !msg.groupAuthor && (
        <p className="mb-0.5 pr-6 font-medium text-[0.6875rem] opacity-80">
          Asesor · desde la app de {CHANNEL_LABEL[channel]}
        </p>
      )}
      {msg.automatic && <AutomaticTag mine={mine} />}
      {msg.forwarded && <ForwardedTag mine={mine} />}
      <Quote msg={msg} mine={mine} />
      {!msg.contentWithheld && <ChoiceTag msg={msg} mine={mine} />}
      <div className={cn('pr-5', removed && 'opacity-60')}>
        {msg.contentWithheld ? <WithheldBody /> : <Body msg={msg} mine={mine} />}
        {!msg.contentWithheld && <MenuChips msg={msg} mine={mine} />}
      </div>
      <MetaRow msg={msg} mine={mine && !sticker} time={time} />
    </Shell>
  )
  if (!msg.hiddenAt && !removed) {
    return (
      <GroupFrame msg={msg} mine={mine} continued={continued}>
        {bubble}
      </GroupFrame>
    )
  }
  return (
    <div className={cn('grid gap-1', mine && 'justify-items-end')}>
      {msg.hiddenAt ? (
        <HiddenMarker msg={msg} mine={mine} open onToggle={() => setExpanded(false)} />
      ) : (
        <RemovedMarker msg={msg} mine={mine} open onToggle={() => setExpanded(false)} />
      )}
      {bubble}
    </div>
  )
})

/** Álbum (cuadrícula 2×2 con «+N»): misma burbuja, con la hora y el estado del último. */
export const AlbumBubble = memo(function AlbumBubble({
  items,
  animate,
}: {
  items: Message[]
  animate: boolean
}) {
  const last = items.at(-1)
  const first = items[0]
  if (!last || !first) return null
  const mine = first.role === 'assistant'
  return (
    <GroupFrame msg={first} mine={mine} continued={false}>
      <Shell msg={first} mine={mine} animate={animate}>
        <GroupAuthorLine msg={first} mine={mine} />
        <AlbumGrid items={items} mine={mine} />
        <MetaRow msg={last} mine={mine} time={formatTime(last.createdAt)} />
      </Shell>
    </GroupFrame>
  )
})
