import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertSafeWebhookUrl,
  assertWebhookUrlShape,
  isBlockedAddress,
  resolveSafeTarget,
  targetPolicyFromEnv,
  UnsafeWebhookTargetError,
  webhookNet,
} from '../../../src/modules/webhooks-out/ssrf'

const PROD = { allowLocal: false }
const DEV = { allowLocal: true }

afterEach(() => {
  vi.restoreAllMocks()
})

describe('direcciones bloqueadas', () => {
  it.each([
    '127.0.0.1',
    '127.255.0.9',
    '10.0.0.5',
    '172.17.0.2',
    '192.168.1.10',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '198.18.0.1',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '::ffff:a9fe:a9fe',
    '64:ff9b::a00:1',
    'no-es-ip',
  ])('%s → bloqueada', (ip) => {
    expect(isBlockedAddress(ip)).toBe(true)
  })

  it.each(['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111'])('%s → pública', (ip) => {
    expect(isBlockedAddress(ip)).toBe(false)
  })
})

describe('forma de la URL', () => {
  it.each([
    ['http://hooks.cliente.com/x', 'https://'],
    ['ftp://hooks.cliente.com/x', 'https://'],
    ['https://usuario:clave@hooks.cliente.com/x', 'usuario'],
    ['https://127.0.0.1/x', 'privada'],
    ['https://2130706433/x', 'privada'], // 127.0.0.1 en decimal (el parser la normaliza)
    ['https://0x7f.1/x', 'privada'],
    ['https://169.254.169.254/latest/meta-data', 'privada'],
    ['https://10.1.2.3/x', 'privada'],
    ['https://[::1]/x', 'privada'],
    ['https://[::ffff:127.0.0.1]/x', 'privada'],
    ['https://localhost/x', 'privada'],
    ['https://api/x', 'dominio público'],
    ['https://postgres.internal/x', 'dominio público'],
    ['https://nas.local/x', 'dominio público'],
    ['no es url', 'inválida'],
  ])('%s → rechazada', (url, msg) => {
    expect(() => assertWebhookUrlShape(url, PROD)).toThrow(UnsafeWebhookTargetError)
    expect(() => assertWebhookUrlShape(url, PROD)).toThrow(new RegExp(msg))
  })

  it('https a un dominio público → válida', () => {
    expect(assertWebhookUrlShape('https://hooks.cliente.com/inmo?x=1', PROD).hostname).toBe(
      'hooks.cliente.com',
    )
  })

  it('desarrollo (variable explícita): http y loopback sí; privadas y metadatos NO', () => {
    expect(() => assertWebhookUrlShape('http://127.0.0.1:18222/a', DEV)).not.toThrow()
    expect(() => assertWebhookUrlShape('http://localhost:18222/a', DEV)).not.toThrow()
    expect(() => assertWebhookUrlShape('http://[::1]:18222/a', DEV)).not.toThrow()
    for (const url of [
      'http://169.254.169.254/latest',
      'http://10.0.0.8/x',
      'http://192.168.0.2/x',
      'http://172.18.0.4:5432/x',
    ]) {
      expect(() => assertWebhookUrlShape(url, DEV), url).toThrow(UnsafeWebhookTargetError)
    }
  })

  it('la excepción local NUNCA aplica en producción', () => {
    expect(
      targetPolicyFromEnv({ NODE_ENV: 'production', WEBHOOKS_ALLOW_LOCAL_TARGETS: true }),
    ).toEqual({ allowLocal: false })
    expect(
      targetPolicyFromEnv({ NODE_ENV: 'development', WEBHOOKS_ALLOW_LOCAL_TARGETS: true }),
    ).toEqual({ allowLocal: true })
    expect(
      targetPolicyFromEnv({ NODE_ENV: 'development', WEBHOOKS_ALLOW_LOCAL_TARGETS: false }),
    ).toEqual({ allowLocal: false })
  })
})

describe('resolución DNS', () => {
  it('dominio que resuelve a una IP privada → rechazado', async () => {
    vi.spyOn(webhookNet, 'resolve').mockResolvedValue([{ address: '10.0.0.7', family: 4 }])
    await expect(assertSafeWebhookUrl('https://interno.ejemplo.com/x', PROD)).rejects.toThrow(
      'resuelve a una dirección privada',
    )
  })

  it('basta UNA dirección privada entre varias para rechazar', async () => {
    vi.spyOn(webhookNet, 'resolve').mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ])
    await expect(resolveSafeTarget('mixto.ejemplo.com', PROD)).rejects.toThrow(
      UnsafeWebhookTargetError,
    )
  })

  it('IPv6 privada o loopback mapeada → rechazada', async () => {
    vi.spyOn(webhookNet, 'resolve').mockResolvedValue([{ address: '::ffff:7f00:1', family: 6 }])
    await expect(resolveSafeTarget('v6.ejemplo.com', PROD)).rejects.toThrow(
      UnsafeWebhookTargetError,
    )
  })

  it('dominio que no resuelve → rechazado con mensaje claro', async () => {
    vi.spyOn(webhookNet, 'resolve').mockRejectedValue(new Error('ENOTFOUND'))
    await expect(resolveSafeTarget('no-existe.ejemplo.com', PROD)).rejects.toThrow(
      'No se pudo resolver',
    )
  })

  it('dominio público → devuelve las direcciones validadas', async () => {
    vi.spyOn(webhookNet, 'resolve').mockResolvedValue([{ address: '93.184.216.34', family: 4 }])
    await expect(resolveSafeTarget('hooks.cliente.com', PROD)).resolves.toEqual([
      { address: '93.184.216.34', family: 4 },
    ])
  })
})
