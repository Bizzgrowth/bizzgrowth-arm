import type { User } from '@inmobiliaria/contracts'
import { MOCK_FACES } from '../mock-faces'
import { DAY, iso, mockId, TENANT_ID } from './core'

// ---------------------------------------------------------------------------
// Equipo
// ---------------------------------------------------------------------------

const teamMember = (
  fullName: string,
  email: string,
  role: User['role'],
  phone: string | null,
): User => ({
  id: mockId(),
  tenantId: TENANT_ID,
  email,
  fullName,
  avatarUrl: MOCK_FACES[email] ?? null,
  avatarSourceUrl: null,
  avatarCrop: null,
  phone,
  role,
  isActive: true,
  status: 'active',
  createdAt: iso(-200 * DAY),
  updatedAt: iso(-20 * DAY),
})

export const team: User[] = [
  teamMember('Laura Restrepo', 'admin@demo.co', 'admin', '+573104567890'),
  teamMember('Carlos Gómez', 'agente@demo.co', 'agent', '+573157778899'),
  teamMember('Sofía Martínez', 'lectura@demo.co', 'read_only', null),
  teamMember('Andrés Pérez', 'andres@demo.co', 'agent', '+573001112233'),
  teamMember('Valentina Ríos', 'valentina@demo.co', 'agent', '+573209998877'),
]

export const userRef = (id: string | null) => {
  const u = team.find((t) => t.id === id)
  return u ? { id: u.id, fullName: u.fullName, avatarUrl: u.avatarUrl, phone: u.phone } : null
}

/** Usuario del equipo que corresponde a la sesión mock (para `assignedTo=me`). */
export function currentMemberId(): string {
  try {
    const raw = localStorage.getItem('inmo-mock-db')
    const db = raw
      ? (JSON.parse(raw) as { sessionUserId?: string; users?: { id: string; email: string }[] })
      : null
    const email = db?.users?.find((u) => u.id === db.sessionUserId)?.email
    const match = team.find((t) => t.email === email)
    if (match) return match.id
  } catch {
    // sin sesión mock
  }
  return team[1]?.id ?? ''
}
