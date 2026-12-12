import type { LeadDetail, LeadListItem } from '@inmobiliaria/contracts'
import { type LeadRow, team } from './crm-seed'

/*
 * «Atendido por» y «quién cambió el estado» en los mocks (MSW): deterministas por lead
 * para ver los tres casos sin servidor. Sin fotos (la Bandeja mock ya las prueba).
 */

type Activity = Pick<LeadListItem, 'avatarUrl' | 'handledBy' | 'statusChange'>

const person = (i: number) => {
  const u = team[i % team.length]
  return u ? { id: u.id, fullName: u.fullName } : null
}

const pick = (id: string) => id.charCodeAt(id.length - 1) % 4

export function leadActivity(l: LeadRow): Activity {
  const n = pick(l.id)
  const fromBot = l.tags.includes('bot') || l.source === 'whatsapp'
  const at = l.lastContactAt ?? l.createdAt
  const human = person(n)
  const handledBy: Activity['handledBy'] =
    n === 0
      ? null
      : n === 1
        ? { kind: 'ai', aiReplies: 6, humanReplies: 0, last: 'ai', lastHuman: null }
        : n === 2
          ? { kind: 'human', aiReplies: 0, humanReplies: 4, last: 'human', lastHuman: human }
          : { kind: 'mixed', aiReplies: 8, humanReplies: 2, last: 'ai', lastHuman: human }
  return {
    avatarUrl: null,
    handledBy,
    statusChange: {
      at,
      source: fromBot ? 'assistant' : 'staff',
      actor: fromBot ? null : person(n + 1),
    },
  }
}

export function leadPeople(l: LeadRow): LeadDetail['handlers'] {
  const h = leadActivity(l).handledBy
  return h?.lastHuman ? [{ user: h.lastHuman, replies: h.humanReplies }] : []
}
