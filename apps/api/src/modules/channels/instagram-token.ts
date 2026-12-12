import { and, eq, ne } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { whatsappChannels } from '../../db/schema'
import { errorMessage, readBody, request } from '../../integrations/http'
import { instagramCredentialsSchema } from '../../integrations/whatsapp/registry'
import { emailTenantAdmins } from '../billing/admin-notice'
import { type ChannelRow, channelAad, decryptCredentials } from '../whatsapp/channels'

/*
 * Renovación automática del token de Instagram.
 *
 * Con el inicio de sesión de Instagram el token de larga duración vale 60 días y se renueva con
 * `GET graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token` (el token debe
 * tener al menos 24 h y seguir vigente; la respuesta trae `expires_in`). Los tokens de página
 * (Instagram vía Facebook, Messenger) no vencen así: no se tocan.
 *
 * Job `instagram-token-refresh` (diario, 04:20 UTC):
 *  - candidatos: canales `instagram` con `loginType = instagram`, no desconectados, conectados
 *    hace ≥ 24 h y que nunca se renovaron, o cuya última renovación tiene ≥ 7 días, o que vencen
 *    en ≤ 15 días. Renovar cada semana deja siempre ~60 días de margen.
 *  - éxito: token nuevo cifrado (misma AAD), `token_expires_at` = ahora + `expires_in`,
 *    `token_refreshed_at`, sin error.
 *  - fallo: `token_refresh_error` y correo a los administradores del tenant (como mucho uno por
 *    canal cada 24 h, `token_alerted_at`). Si Meta dice que el token ya no vale (código 190), el
 *    canal pasa a `error` con el motivo: hay que reconectarlo (Configuración → Canales).
 */

const DAY = 86_400_000
const MIN_TOKEN_AGE = DAY
const REFRESH_EVERY = 7 * DAY
const REFRESH_BEFORE_EXPIRY = 15 * DAY
const ALERT_EVERY = DAY

type Deps = Pick<AppDeps, 'data' | 'cipher' | 'env' | 'integrations' | 'logger' | 'email'>

export interface TokenRefreshResult {
  checked: number
  refreshed: number
  failed: number
  alerted: number
}

class RefreshError extends Error {
  constructor(
    message: string,
    readonly revoked: boolean,
  ) {
    super(message)
  }
}

/** ¿Toca renovar este canal ahora? */
export function needsRefresh(row: ChannelRow, now: Date): boolean {
  if (!row.connectedAt || now.getTime() - row.connectedAt.getTime() < MIN_TOKEN_AGE) return false
  if (!row.tokenRefreshedAt) return true
  if (now.getTime() - row.tokenRefreshedAt.getTime() >= REFRESH_EVERY) return true
  return Boolean(
    row.tokenExpiresAt && row.tokenExpiresAt.getTime() - now.getTime() <= REFRESH_BEFORE_EXPIRY,
  )
}

async function callRefresh(
  deps: Deps,
  token: string,
): Promise<{ accessToken: string; expiresIn: number }> {
  const url = `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`
  let res: Response
  try {
    res = await request(deps.integrations.fetch, 'Instagram', url, { timeoutMs: 15_000 })
  } catch (err) {
    throw new RefreshError(`No se pudo contactar a Instagram: ${errorMessage(err)}`, false)
  }
  const body = (await readBody(res)) as {
    access_token?: unknown
    expires_in?: unknown
    error?: { code?: unknown; message?: unknown }
  } | null
  if (!res.ok || !body || typeof body.access_token !== 'string') {
    const code = Number(body?.error?.code)
    // El mensaje de Meta puede traer el token: no se guarda tal cual, solo el código.
    throw new RefreshError(
      code === 190
        ? 'El token de Instagram venció o fue revocado'
        : `Instagram rechazó la renovación (HTTP ${res.status}${Number.isFinite(code) ? `, código ${code}` : ''})`,
      code === 190,
    )
  }
  const expiresIn = Number(body.expires_in)
  return {
    accessToken: body.access_token,
    expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 60 * 24 * 3600,
  }
}

async function alertAdmins(deps: Deps, row: ChannelRow, reason: string, revoked: boolean) {
  const handle = row.accountHandle ? ` (${row.accountHandle})` : ''
  return emailTenantAdmins(deps, row.tenantId, (name) => ({
    subject: `${name}: no pudimos renovar el acceso de Instagram${handle}`,
    title: 'Renueva la conexión de Instagram',
    intro: [
      `El acceso del canal "${row.name}"${handle} dura 60 días y lo renovamos solos, pero esta vez falló: ${reason}.`,
      revoked
        ? 'El Empleado IA ya no puede responder por Instagram hasta que vuelvas a conectar la cuenta.'
        : `Lo volveremos a intentar mañana${row.tokenExpiresAt ? `; el acceso actual vence el ${row.tokenExpiresAt.toISOString().slice(0, 10)}` : ''}. Si sigue fallando, reconecta la cuenta.`,
      'Ve a Conectores › Canales › Instagram › Reconectar y pega un token nuevo.',
    ],
    cta: { label: 'Abrir canales', path: '/conectores?tab=channels' },
  }))
}

/** Renueva los tokens de Instagram que lo necesiten (todos los tenants). */
export async function refreshInstagramTokens(
  deps: Deps,
  opts: { now?: Date; channelId?: string } = {},
): Promise<TokenRefreshResult> {
  const now = opts.now ?? deps.integrations.clock.now()
  const rows = await deps.data.withSystem((tx) =>
    tx
      .select()
      .from(whatsappChannels)
      .where(
        and(
          eq(whatsappChannels.provider, 'instagram'),
          ne(whatsappChannels.status, 'disconnected'),
          ...(opts.channelId ? [eq(whatsappChannels.id, opts.channelId)] : []),
        ),
      ),
  )
  const out: TokenRefreshResult = { checked: 0, refreshed: 0, failed: 0, alerted: 0 }
  for (const row of rows) {
    const creds = instagramCredentialsSchema.safeParse(decryptCredentials(deps, row) ?? {})
    if (!creds.success || creds.data.loginType !== 'instagram') continue
    if (!needsRefresh(row, now)) continue
    out.checked++
    try {
      const fresh = await callRefresh(deps, creds.data.accessToken)
      await deps.data.withSystem((tx) =>
        tx
          .update(whatsappChannels)
          .set({
            credentialsEncrypted: deps.cipher.encryptJson(
              { ...creds.data, accessToken: fresh.accessToken },
              channelAad(row.tenantId, row.id),
            ),
            tokenRefreshedAt: now,
            tokenExpiresAt: new Date(now.getTime() + fresh.expiresIn * 1000),
            tokenRefreshError: null,
            tokenAlertedAt: null,
            updatedAt: now,
          })
          .where(eq(whatsappChannels.id, row.id)),
      )
      out.refreshed++
      deps.logger.info({ channelId: row.id, tenantId: row.tenantId }, 'token de Instagram renovado')
    } catch (err) {
      out.failed++
      const reason = err instanceof RefreshError ? err.message : errorMessage(err)
      const revoked = err instanceof RefreshError && err.revoked
      const alert =
        !row.tokenAlertedAt || now.getTime() - row.tokenAlertedAt.getTime() >= ALERT_EVERY
      deps.logger.warn(
        { channelId: row.id, tenantId: row.tenantId, reason },
        'no se pudo renovar el token de Instagram',
      )
      if (alert) {
        try {
          if ((await alertAdmins(deps, row, reason, revoked)) > 0) out.alerted++
        } catch (mailErr) {
          deps.logger.warn({ err: errorMessage(mailErr) }, 'no se pudo avisar a los admins')
        }
      }
      await deps.data.withSystem((tx) =>
        tx
          .update(whatsappChannels)
          .set({
            tokenRefreshError: reason,
            ...(alert ? { tokenAlertedAt: now } : {}),
            ...(revoked ? { status: 'error', lastError: `${reason}: reconecta el canal` } : {}),
            updatedAt: now,
          })
          .where(eq(whatsappChannels.id, row.id)),
      )
    }
  }
  return out
}
