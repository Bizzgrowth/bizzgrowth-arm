import { describe, expect, it } from 'vitest'
import {
  actorCanReadPrivate,
  createMediaSigner,
  type MediaAccess,
  mediaAccessOf,
  mediaSigningSecret,
  signPrivateMediaInJson,
} from '../../src/lib/media-access'
import { M, MEDIA_CORPUS, OTHER, T, U } from '../support/media-corpus'

describe('mediaAccessOf (lista blanca de /media)', () => {
  it.each(MEDIA_CORPUS)('%s → %s', (key, kind) => {
    expect(mediaAccessOf(key).kind).toBe(kind)
  })

  it('permiso de cada privado', () => {
    const perm = (k: string) => {
      const a = mediaAccessOf(k)
      return a.kind === 'private' ? a.permission : null
    }
    expect(perm(`${T}/documents/x.pdf`)).toBe('documents:read')
    expect(perm(`${T}/escalations/x.png`)).toBe('escalations:read')
    expect(perm(`${T}/whatsapp/x.ogg`)).toBe('conversations:read')
    expect(perm(`${T}/branding/logo-original-${U}.png`)).toBe('settings:read')
    expect(perm(`${T}/avatars/${U}-original-${M}.jpg`)).toBe('profile:read')
  })
})

describe('SEC-37: la clave se valida antes de clasificarla', () => {
  it.each([
    `${T}/documents/../${OTHER}/documents/x.pdf`,
    `${T}/escalations/./x.png`,
    `${T}//documents/x.pdf`,
    `/${T}/documents/x.pdf`,
    `${T}/properties/${M}/../../${OTHER}/documents/x.webp`,
    `seed/../${T}/documents/x.jpg`,
    `${T}/documents/x pdf.pdf`,
    `${T}/documents/x.pdf\u0000`,
    `${T}/documents/${'a'.repeat(520)}.pdf`,
  ])('%s → denied', (key) => {
    // Antes, las cuatro primeras salían `private` (solo el storage frenaba el `..`).
    expect(mediaAccessOf(key)).toEqual({ kind: 'denied' })
  })
})

describe('actorCanReadPrivate', () => {
  const priv = (k: string) => mediaAccessOf(k) as Extract<MediaAccess, { kind: 'private' }>
  const admin = { tenantId: T, userId: U, role: 'admin' as const }

  it('mismo tenant + permiso; otro tenant nunca', () => {
    const doc = `${T}/documents/x.pdf`
    expect(actorCanReadPrivate(admin, doc, priv(doc))).toBe(true)
    expect(actorCanReadPrivate({ ...admin, tenantId: OTHER }, doc, priv(doc))).toBe(false)
    expect(actorCanReadPrivate({ ...admin, role: 'read_only' }, doc, priv(doc))).toBe(false)
    const esc = `${T}/escalations/x.png`
    expect(actorCanReadPrivate({ ...admin, role: 'read_only' }, esc, priv(esc))).toBe(true)
  })

  it('el original del avatar solo para su dueño', () => {
    const own = `${T}/avatars/${U}-original-${M}.jpg`
    const other = `${T}/avatars/${M}-original-${U}.jpg`
    expect(actorCanReadPrivate(admin, own, priv(own))).toBe(true)
    expect(actorCanReadPrivate(admin, other, priv(other))).toBe(false)
  })
})

describe('URLs firmadas', () => {
  const signer = createMediaSigner('k'.repeat(32), 3600)
  const key = `${T}/escalations/${U}.png`
  const parse = (q: string) =>
    Object.fromEntries(new URLSearchParams(q)) as { exp: string; sig: string }

  it('válida dentro de la vigencia, vencida después; otra clave o secreto → inválida', () => {
    const now = Date.UTC(2026, 10, 7, 12, 0, 0)
    const { exp, sig } = parse(signer.query(key, now))
    expect(signer.verify(key, exp, sig, now)).toBe(true)
    expect(signer.verify(key, exp, sig, now + 3600_000 - 1)).toBe(true)
    expect(signer.verify(key, exp, sig, now + 2 * 3600_000)).toBe(false)
    expect(signer.verify(`${T}/escalations/otro.png`, exp, sig, now)).toBe(false)
    expect(createMediaSigner('z'.repeat(32), 3600).verify(key, exp, sig, now)).toBe(false)
    expect(signer.verify(key, String(Number(exp) + 900), sig, now)).toBe(false)
    expect(signer.verify(key, undefined, sig, now)).toBe(false)
    expect(signer.verify(key, exp, 'corta', now)).toBe(false)
  })

  it('misma URL dentro de un tramo (ttl/4): el JSON conserva su ETag', () => {
    const t0 = Date.UTC(2026, 10, 7, 12, 0, 1)
    expect(signer.query(key, t0)).toBe(signer.query(key, t0 + 10 * 60_000))
    expect(signer.query(key, t0)).not.toBe(signer.query(key, t0 + 20 * 60_000))
  })

  it('rechaza vigencias absurdas aunque la firma sea auténtica', () => {
    const long = createMediaSigner('k'.repeat(32), 30 * 24 * 3600)
    const now = Date.now()
    const { exp, sig } = parse(long.query(key, now))
    expect(signer.verify(key, exp, sig, now)).toBe(false)
  })

  it('secreto derivado de BETTER_AUTH_SECRET si no hay MEDIA_URL_SECRET (y distinto de él)', () => {
    const auth = 'a'.repeat(40)
    const derived = mediaSigningSecret({ BETTER_AUTH_SECRET: auth })
    expect(derived).toHaveLength(64)
    expect(derived).not.toBe(auth)
    expect(mediaSigningSecret({ BETTER_AUTH_SECRET: auth, MEDIA_URL_SECRET: 'm'.repeat(32) })).toBe(
      'm'.repeat(32),
    )
  })
})

describe('signPrivateMediaInJson', () => {
  const signer = createMediaSigner('k'.repeat(32), 3600)
  const now = Date.UTC(2026, 10, 7, 12, 0, 0)
  const actor = { tenantId: T, userId: U, role: 'agent' as const }

  it('firma solo los privados que el actor puede leer', () => {
    const json = JSON.stringify({
      a: `/media/${T}/escalations/${U}.png`,
      b: `/media/${OTHER}/escalations/${U}.png`,
      c: `/media/${T}/properties/${M}/image.webp`,
      d: `https://app.test/api/media/${T}/whatsapp/${U}.ogg`,
      e: `/media/${T}/properties/${M}/source.jpg`,
      f: `/media/${T}/documents/${U}.pdf?exp=1&sig=x`,
      g: `texto con /media/${T}/escalations/${U}.png dentro`,
    })
    const out = JSON.parse(signPrivateMediaInJson(json, signer, actor, now)) as Record<
      string,
      string
    >
    expect(out.a).toBe(
      `/media/${T}/escalations/${U}.png?${signer.query(`${T}/escalations/${U}.png`, now)}`,
    )
    expect(out.b).toBe(`/media/${OTHER}/escalations/${U}.png`)
    expect(out.c).toBe(`/media/${T}/properties/${M}/image.webp`)
    expect(out.d).toMatch(/^https:\/\/app\.test\/api\/media\/.+\.ogg\?exp=\d+&sig=[\w-]{43}$/)
    expect(out.e).toBe(`/media/${T}/properties/${M}/source.jpg`)
    expect(out.f).toBe(`/media/${T}/documents/${U}.pdf?exp=1&sig=x`)
    expect(out.g).toBe(`texto con /media/${T}/escalations/${U}.png dentro`)
  })

  it('read_only no recibe firma de documentos (no tiene documents:read)', () => {
    const json = JSON.stringify({ url: `/media/${T}/documents/${U}.pdf` })
    expect(signPrivateMediaInJson(json, signer, { ...actor, role: 'read_only' }, now)).toBe(json)
  })
})
