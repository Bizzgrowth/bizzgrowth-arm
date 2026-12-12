import type { UserInviteResult, UserRole } from '@inmobiliaria/contracts'
import { Client, type IntApp, TEST_DOMAIN, tokenFromOutbox, uniq } from '../../support/int-app'

/** Contraseña de los miembros invitados en pruebas (cumple la política: 12+, no común). */
export const MEMBER_PASSWORD = 'Rio-Cauca-Amanecer-77'

/**
 * (Solo pruebas) Invita un miembro con el rol dado al tenant del `admin`, define su contraseña
 * con el enlace del correo y devuelve su cliente autenticado.
 */
export async function addMember(
  t: IntApp,
  admin: Client,
  role: UserRole,
  fullName = `Miembro ${role}`,
): Promise<{ client: Client; id: string; email: string }> {
  const email = `${role.replace('_', '-')}-${uniq()}@${TEST_DOMAIN}`
  const inv = await admin.post<UserInviteResult>('/v1/users/invite', { email, fullName, role })
  if (inv.status !== 201) throw new Error(`invitación falló: ${JSON.stringify(inv.body)}`)
  const password = MEMBER_PASSWORD
  const reset = await new Client(t.app).post('/auth/reset-password', {
    token: tokenFromOutbox(t.outbox, email),
    newPassword: password,
  })
  if (reset.status !== 200) throw new Error(`reset falló: ${JSON.stringify(reset.body)}`)
  const client = new Client(t.app)
  await client.signIn(email, password)
  return { client, id: inv.body.data.user.id, email }
}
