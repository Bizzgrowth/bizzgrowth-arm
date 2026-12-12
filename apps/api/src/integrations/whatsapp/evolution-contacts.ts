import { digits, evolutionAddress } from './phone'
import type { ContactProfileInfo, GroupParticipant, NumberCheck } from './types'

/*
 * Contactos en Evolution API v2.3.x (WhatsApp por QR). Rutas verificadas en el código de
 * la v2.3.7 (`src/api/routes/chat.router.ts`, `src/validate/chat.schema.ts`,
 * `whatsapp.baileys.service.ts`):
 *  - POST /chat/whatsappNumbers/{instance}   { numbers: string[] }
 *      → [{ exists, jid, number, name?, lid? }]   (`OnWhatsAppDto`)
 *  - POST /chat/fetchProfile/{instance}      { number }
 *      → { wuid, name, numberExists, picture, status, isBusiness, email?, description?, website? }
 *      (400 si el número no tiene WhatsApp)
 *  - POST /chat/fetchBusinessProfile/{instance} { number }
 *      → { isBusiness, description?, email?, website?[] … }
 *  - POST /chat/updateBlockStatus/{instance} { number, status: 'block' | 'unblock' }
 *      → { block: 'success' }
 *  - GET /group/participants/{instance}?groupJid=…   (verificado en producción, 2.3.8)
 *      → { participants: [{ id: '…@lid', username, name, imgUrl, admin? }] } (sin teléfono)
 * La llamada HTTP (clave de la instancia, errores) es la de `evolution.ts`.
 */

type Json = Record<string, unknown>
type Call = <T = Json>(method: string, path: string, json?: unknown) => Promise<T>

const asObj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
const asStr = (v: unknown): string => (typeof v === 'string' ? v : '')
const strOrNull = (v: unknown): string | null => {
  const s = asStr(v).trim()
  return s ? s : null
}

/** `status` de fetchProfile: texto o `{ status, setAt }` según la versión de Baileys. */
function aboutOf(v: unknown): string | null {
  if (typeof v === 'string') return strOrNull(v)
  return strOrNull(asObj(v).status)
}

/** `website` llega como texto o como lista. */
function websiteOf(v: unknown): string | null {
  if (Array.isArray(v)) return strOrNull(v.find((x) => typeof x === 'string'))
  return strOrNull(v)
}

export function evolutionContactOps(call: Call, inst: string) {
  return {
    async checkNumbers(numbers: string[]): Promise<NumberCheck[]> {
      const list = await call<unknown>('POST', `/chat/whatsappNumbers/${inst}`, {
        numbers: numbers.map((n) => (n.startsWith('+lid') ? evolutionAddress(n) : digits(n))),
      })
      return (Array.isArray(list) ? list : []).map((raw) => {
        const r = asObj(raw)
        return {
          number: asStr(r.number),
          exists: r.exists === true,
          jid: strOrNull(r.jid),
          name: strOrNull(r.name),
        }
      })
    },

    async contactProfile(to: string): Promise<ContactProfileInfo | null> {
      const number = evolutionAddress(to)
      const p = asObj(await call<unknown>('POST', `/chat/fetchProfile/${inst}`, { number }))
      if (p.numberExists === false) return null
      const out: ContactProfileInfo = {
        name: strOrNull(p.name),
        about: aboutOf(p.status),
        pictureUrl: strOrNull(p.picture),
        isBusiness: typeof p.isBusiness === 'boolean' ? p.isBusiness : null,
        description: strOrNull(p.description),
        email: strOrNull(p.email),
        website: websiteOf(p.website),
        // Según la versión de Evolution API puede traer `username` (sin «@»); si no llega, queda null.
        username: strOrNull(p.username)?.replace(/^@/, '') ?? null,
      }
      if (out.isBusiness && !out.description && !out.email && !out.website) {
        try {
          const b = asObj(
            await call<unknown>('POST', `/chat/fetchBusinessProfile/${inst}`, { number }),
          )
          out.description = strOrNull(b.description)
          out.email = strOrNull(b.email)
          out.website = websiteOf(b.website)
        } catch {
          // El perfil de empresa es un extra: sin él se muestra lo demás.
        }
      }
      return out
    },

    async groupParticipants(groupJid: string): Promise<GroupParticipant[]> {
      const out = await call<unknown>(
        'GET',
        `/group/participants/${inst}?groupJid=${encodeURIComponent(groupJid)}`,
      )
      const list = Array.isArray(out) ? out : asObj(out).participants
      return (Array.isArray(list) ? list : []).flatMap((raw) => {
        const r = asObj(raw)
        const id = strOrNull(r.id)
        return id
          ? [
              {
                id,
                username: strOrNull(r.username)?.replace(/^@/, '') ?? null,
                name: strOrNull(r.name),
                imgUrl: strOrNull(r.imgUrl),
              },
            ]
          : []
      })
    },

    async setBlocked(to: string, blocked: boolean): Promise<void> {
      await call('POST', `/chat/updateBlockStatus/${inst}`, {
        number: evolutionAddress(to),
        status: blocked ? 'block' : 'unblock',
      })
    },
  }
}
