import type { Message } from '@inmobiliaria/contracts'

/*
 * Álbumes como en WhatsApp: fotos o videos SEGUIDOS del mismo autor, enviados en ráfaga
 * (menos de `ALBUM_GAP_MS` entre uno y otro), sin texto en medio, se muestran juntos en una
 * cuadrícula 2×2 con «+N». Lo eliminado, lo que lleva cita y lo que se está enviando van solos.
 */

/** Separación máxima entre dos fotos/videos del mismo álbum. */
export const ALBUM_GAP_MS = 60_000
/** Desde cuántos elementos se agrupa (WhatsApp: 4; con 2–3 la cuadrícula queda pobre). */
export const ALBUM_MIN = 4

export type ThreadItem =
  | { kind: 'msg'; key: string; msg: Message }
  | { kind: 'album'; key: string; items: Message[] }

// En un grupo, cada participante es un autor distinto (su clave).
const authorKey = (m: Message) =>
  `${m.role}:${m.author ?? ''}:${m.senderUserId ?? ''}:${m.humanViaProvider ? 1 : 0}:${m.groupAuthor?.key ?? ''}`

export function isAlbumable(m: Message): boolean {
  return (
    (m.kind === 'image' || m.kind === 'video') &&
    !!m.media &&
    !m.deletedAt &&
    !m.quoted &&
    !m.id.startsWith('pending-')
  )
}

/** Agrupa los mensajes en orden cronológico (ascendente). */
export function groupAlbums(messages: readonly Message[]): ThreadItem[] {
  const out: ThreadItem[] = []
  let run: Message[] = []
  const flush = () => {
    if (run.length >= ALBUM_MIN) {
      out.push({ kind: 'album', key: `album-${run[0]?.id}`, items: run })
    } else {
      for (const m of run) out.push({ kind: 'msg', key: m.id, msg: m })
    }
    run = []
  }
  for (const m of messages) {
    const prev = run.at(-1)
    const fits =
      prev &&
      isAlbumable(m) &&
      authorKey(prev) === authorKey(m) &&
      new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() <= ALBUM_GAP_MS &&
      // Un pie de foto en medio del álbum lo corta (salvo el del primero, que es el común).
      !m.media?.caption
    if (fits) {
      run.push(m)
      continue
    }
    flush()
    if (isAlbumable(m)) run = [m]
    else out.push({ kind: 'msg', key: m.id, msg: m })
  }
  flush()
  return out
}
