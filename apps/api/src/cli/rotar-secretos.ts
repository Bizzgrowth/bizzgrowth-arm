/**
 * Re-cifrado de lo guardado en la base al rotar claves (SEC-16, docs/seguridad/ROTACION.md).
 * Lo invoca `scripts/rotar-secretos.sh`; también se puede usar suelto:
 *
 *   docker compose -f infra/docker/compose.yaml run --rm --no-deps api \
 *     node dist/rotar-secretos.mjs <orden> [--aplicar]
 *
 * Órdenes (sin `--aplicar` solo informan; con `--aplicar` escriben, en UNA transacción: si un
 * solo dato no se puede descifrar no se cambia nada y termina con código 1, salvo con
 * `--omitir-ilegibles`, que deja intactos los que YA eran ilegibles antes de rotar, p. ej. los
 * marcadores `seed-inutilizable` del seed, y re-cifra el resto):
 *   estado         cuántos datos usan la clave actual, una anterior o ninguna conocida.
 *   recifrar-datos credenciales cifradas con APP_ENCRYPTION_KEY (integraciones, webhooks
 *                  salientes, canales de WhatsApp/Instagram/Messenger): las que tengan una clave
 *                  de APP_ENCRYPTION_KEY_PREVIOUS se vuelven a cifrar con APP_ENCRYPTION_KEY.
 *   recifrar-2fa   secretos TOTP (Better Auth, `auth.two_factor.secret`): los cifrados con
 *                  BETTER_AUTH_SECRET_PREVIOUS (separadas por comas) pasan a BETTER_AUTH_SECRET.
 *                  Los códigos de recuperación son HMAC (irreversibles): no se pueden convertir,
 *                  dejan de valer y cada usuario los regenera (ver ROTACION.md).
 *
 * Variables: DATABASE_ADMIN_URL (app_admin, BYPASSRLS), APP_ENCRYPTION_KEY,
 * APP_ENCRYPTION_KEY_PREVIOUS, BETTER_AUTH_SECRET y BETTER_AUTH_SECRET_PREVIOUS. Nunca imprime
 * secretos ni datos descifrados: solo conteos e ids.
 */
import { symmetricDecrypt, symmetricEncrypt } from 'better-auth/crypto'
import type { Sql, TransactionSql } from 'postgres'
import { resolveSecretFiles } from '../config/secret-files'
import { createSqlClient } from '../db/client'
import { type Cipher, createCipher } from '../lib/crypto'
import { aadFor } from '../modules/integrations/service'
import { secretAad } from '../modules/webhooks-out/dispatcher'
import { channelAad } from '../modules/whatsapp/channels'

/** Entorno con los secretos `_FILE` ya leídos. */
const secretEnv = resolveSecretFiles()

const csv = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

function need(name: string): string {
  const v = secretEnv[name]
  if (!v) throw new Error(`Falta la variable ${name}`)
  return v
}

/** Un dato cifrado con su AAD y cómo escribir el nuevo valor. */
interface Encrypted {
  label: string
  value: string
  aad: string
  write: (tx: TransactionSql, next: string) => Promise<unknown>
}

async function encryptedData(sql: Sql): Promise<Encrypted[]> {
  const out: Encrypted[] = []
  const integ = await sql<{ id: string; tenant_id: string; kind: string; v: string }[]>`
    select id, tenant_id, kind, secrets_encrypted as v from public.integration_settings
    where secrets_encrypted is not null`
  for (const r of integ) {
    out.push({
      label: `integration_settings ${r.id} (${r.kind})`,
      value: r.v,
      aad: aadFor(r.tenant_id, r.kind as Parameters<typeof aadFor>[1]),
      write: (tx, next) =>
        tx`update public.integration_settings set secrets_encrypted = ${next}
           where id = ${r.id} and secrets_encrypted = ${r.v}`,
    })
  }
  const hooks = await sql<{ id: string; tenant_id: string; v: string; p: string | null }[]>`
    select id, tenant_id, secret_encrypted as v, previous_secret_encrypted as p
    from public.webhook_endpoints`
  for (const r of hooks) {
    out.push({
      label: `webhook_endpoints ${r.id} (secreto)`,
      value: r.v,
      aad: secretAad(r.tenant_id, r.id),
      write: (tx, next) =>
        tx`update public.webhook_endpoints set secret_encrypted = ${next}
           where id = ${r.id} and secret_encrypted = ${r.v}`,
    })
    const prev = r.p
    if (prev) {
      out.push({
        label: `webhook_endpoints ${r.id} (secreto anterior)`,
        value: prev,
        aad: secretAad(r.tenant_id, r.id),
        write: (tx, next) =>
          tx`update public.webhook_endpoints set previous_secret_encrypted = ${next}
             where id = ${r.id} and previous_secret_encrypted = ${prev}`,
      })
    }
  }
  const channels = await sql<{ id: string; tenant_id: string; v: string }[]>`
    select id, tenant_id, credentials_encrypted as v from public.whatsapp_channels
    where credentials_encrypted is not null`
  for (const r of channels) {
    out.push({
      label: `whatsapp_channels ${r.id}`,
      value: r.v,
      aad: channelAad(r.tenant_id, r.id),
      write: (tx, next) =>
        tx`update public.whatsapp_channels set credentials_encrypted = ${next}
           where id = ${r.id} and credentials_encrypted = ${r.v}`,
    })
  }
  return out
}

/** Formato `v1.<kid>.<iv>.<ct>.<tag>` de `lib/crypto.ts` (lo demás nunca fue un dato cifrado). */
const isV1 = (v: string) => v.startsWith('v1.') && v.split('.').length === 5

/** Comprueba cada dato y, con `apply`, re-cifra los que usan una clave anterior. */
async function reencryptData(sql: Sql, cipher: Cipher, apply: boolean, skipUnreadable: boolean) {
  const items = await encryptedData(sql)
  const invalid = items.filter((i) => !isV1(i.value))
  const failures: string[] = []
  const next = new Map<Encrypted, string>()
  let current = 0
  for (const item of items) {
    if (!isV1(item.value)) continue
    try {
      const plain = cipher.decrypt(item.value, item.aad)
      if (cipher.needsReencrypt(item.value)) next.set(item, cipher.encrypt(plain, item.aad))
      else current++
    } catch {
      failures.push(item.label)
    }
  }
  console.log(
    `[datos] ${items.length} cifrados · ${current} con la clave actual · ${next.size} con una anterior · ${failures.length} ilegibles · ${invalid.length} con formato no válido`,
  )
  for (const f of failures)
    console.log(`[datos]   ilegible (¿falta la clave en APP_ENCRYPTION_KEY_PREVIOUS?): ${f}`)
  for (const i of invalid)
    console.log(`[datos]   formato no válido (nunca se pudo leer): ${i.label}`)
  if ((failures.length || invalid.length) && !skipUnreadable) return false
  if (!apply || next.size === 0) return true
  await sql.begin(async (tx) => {
    for (const [item, value] of next) {
      const res = (await item.write(tx, value)) as { count: number }
      if (res.count !== 1) throw new Error(`El dato cambió mientras se re-cifraba: ${item.label}`)
    }
  })
  console.log(`[datos] re-cifrados ${next.size} con la clave actual`)
  return true
}

async function tryDecrypt(key: string, data: string): Promise<string | null> {
  try {
    return await symmetricDecrypt({ key, data })
  } catch {
    return null
  }
}

async function reencryptTotp(
  sql: Sql,
  current: string,
  previous: string[],
  apply: boolean,
  skipUnreadable: boolean,
) {
  const rows = await sql<{ id: string; user_id: string; secret: string; codes: string }[]>`
    select id, user_id, secret, backup_codes as codes from auth.two_factor`
  const updates: { id: string; old: string; next: string }[] = []
  const failures: string[] = []
  let ok = 0
  for (const r of rows) {
    if ((await tryDecrypt(current, r.secret)) !== null) {
      ok++
      continue
    }
    let plain: string | null = null
    for (const key of previous) {
      plain = await tryDecrypt(key, r.secret)
      if (plain !== null) break
    }
    if (plain === null) failures.push(`usuario ${r.user_id}`)
    else
      updates.push({
        id: r.id,
        old: r.secret,
        next: await symmetricEncrypt({ key: current, data: plain }),
      })
  }
  const withCodes = rows.filter((r) => r.codes && r.codes !== '[]').length
  console.log(
    `[2fa] ${rows.length} con verificación en dos pasos · ${ok} con el secreto actual · ${updates.length} con uno anterior · ${failures.length} ilegibles · ${withCodes} con códigos de recuperación`,
  )
  for (const f of failures)
    console.log(`[2fa]   ilegible (¿falta BETTER_AUTH_SECRET_PREVIOUS?): ${f}`)
  if (failures.length && !skipUnreadable) return false
  if (!apply || updates.length === 0) return true
  await sql.begin(async (tx) => {
    for (const u of updates) {
      const res =
        await tx`update auth.two_factor set secret = ${u.next} where id = ${u.id} and secret = ${u.old}`
      if (res.count !== 1) throw new Error('Un secreto 2FA cambió mientras se re-cifraba')
    }
  })
  console.log(`[2fa] re-cifrados ${updates.length} secretos TOTP con BETTER_AUTH_SECRET`)
  console.log(
    '[2fa] los códigos de recuperación anteriores ya no valen: cada usuario debe regenerarlos',
  )
  return true
}

async function main() {
  const order = process.argv[2]
  const apply = process.argv.includes('--aplicar')
  const skip = process.argv.includes('--omitir-ilegibles')
  if (!order || !['estado', 'recifrar-datos', 'recifrar-2fa'].includes(order)) {
    console.log(
      'Uso: node dist/rotar-secretos.mjs <estado|recifrar-datos|recifrar-2fa> [--aplicar] [--omitir-ilegibles]',
    )
    process.exitCode = 2
    return
  }
  const sql = createSqlClient(need('DATABASE_ADMIN_URL'), { max: 1 })
  try {
    let good = true
    if (order === 'estado' || order === 'recifrar-datos') {
      const cipher = createCipher(
        need('APP_ENCRYPTION_KEY'),
        csv(secretEnv.APP_ENCRYPTION_KEY_PREVIOUS),
      )
      good = (await reencryptData(sql, cipher, order === 'recifrar-datos' && apply, skip)) && good
    }
    if (order === 'estado' || order === 'recifrar-2fa') {
      const current = need('BETTER_AUTH_SECRET')
      const previous = csv(secretEnv.BETTER_AUTH_SECRET_PREVIOUS).filter((s) => s !== current)
      good =
        (await reencryptTotp(sql, current, previous, order === 'recifrar-2fa' && apply, skip)) &&
        good
    }
    if (!apply && order !== 'estado') console.log('(simulación: añade --aplicar para escribir)')
    if (!good) process.exitCode = 1
  } finally {
    await sql.end({ timeout: 5 })
  }
}

main().catch((err: unknown) => {
  console.error(`[rotar-secretos] ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 1
})
