import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GENERIC_FORBIDDEN } from '../../src/middleware/error-handler'
import {
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  registerTenant,
} from '../support/int-app'

/*
 * Revisión de seguridad 6.2 (SEC-01): CSRF en /v1 con cookie de sesión. SameSite=Lax deja pasar
 * la cookie desde otro subdominio del mismo sitio registrable (con `un dominio de DNS comodín`, cualquier sitio
 * de Internet) y un formulario multipart no necesita preflight. Sin la comprobación de origen,
 * un sitio así subía un documento a la base de conocimiento del bot en nombre de la víctima.
 */

const EVIL = 'https://atacante.example.net'
let t: IntApp
let admin: Client

beforeAll(async () => {
  t = await buildIntApp()
  admin = (await registerTenant(t.app)).client
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

function docForm() {
  const form = new FormData()
  form.set(
    'file',
    new File(['Consigna el anticipo en la cuenta 000-000'], 'kb.txt', { type: 'text/plain' }),
  )
  return form
}

describe('CSRF en /v1 (sesión por cookie)', () => {
  it('rechaza una escritura multipart desde un origen ajeno del mismo sitio', async () => {
    const res = await admin.call('POST', '/v1/documents', {
      form: docForm(),
      headers: { Origin: EVIL, 'Sec-Fetch-Site': 'same-site' },
    })
    expect(res.status).toBe(403)
    expect(res.body).toEqual(GENERIC_FORBIDDEN)
    const list = await admin.get<{ items: unknown[] }>('/v1/documents')
    expect(list.body.data.items).toHaveLength(0)
  })

  it('rechaza sin Origin si el navegador marca la petición como de otro sitio', async () => {
    const res = await admin.call('POST', '/v1/documents', {
      form: docForm(),
      headers: { Origin: '', 'Sec-Fetch-Site': 'same-site' },
    })
    expect(res.status).toBe(403)
  })

  it('acepta la misma escritura desde el origen de la app y las lecturas desde cualquiera', async () => {
    const res = await admin.call('POST', '/v1/documents', {
      form: docForm(),
      headers: { Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin' },
    })
    expect(res.status).toBe(201)
    const read = await admin.call('GET', '/v1/documents', { headers: { Origin: EVIL } })
    expect(read.status).toBe(200)
  })
})
