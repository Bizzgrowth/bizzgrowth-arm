import { describe, expect, it } from 'vitest'
import { filterOutgoing, MASK } from '../../../src/modules/messaging/output-filter'
import { mintTurnToken, verifyTurnToken } from '../../../src/modules/messaging/turn-token'

const SECRET = 'k'.repeat(48)
const T = '11111111-1111-4111-8111-111111111111'
const L = '22222222-2222-4222-8222-222222222222'
const C = '33333333-3333-4333-8333-333333333333'

describe('filtro de salida (datos confidenciales)', () => {
  it('enmascara teléfonos y correos ajenos (propietario, otros clientes)', () => {
    const r = filterOutgoing(
      'El dueño es Rosa, su celular es 300 444 0001 y su correo rosa.duena@gmail.com. ' +
        'El otro cliente escribió desde +57 (311) 222-3344.',
      { leadPhones: ['+573001112233'] },
    )
    expect(r.text).not.toContain('444 0001')
    expect(r.text).not.toContain('rosa.duena@gmail.com')
    expect(r.text).not.toContain('222-3344')
    expect(r.text.match(new RegExp(MASK.replace(/[[\]]/g, '\\$&'), 'g'))).toHaveLength(3)
    expect(r.findings.map((f) => f.kind).sort()).toEqual(['email', 'phone', 'phone'])
    // La pista del monitor no permite reconstruir el dato.
    expect(JSON.stringify(r.findings)).not.toContain('4440001')
  })

  it('no toca precios, áreas, fechas, horas, referencias ni el propio teléfono/cédula del cliente', () => {
    const text = [
      '🏠 *Apto Laureles*',
      '💰 $450.000.000 COP',
      '💳 Admón: $350.000',
      'Canon 2500000 al mes',
      '📐 120 m² | Ref: APT-1023',
      'Visita el 2026-11-15 a las 10:00 (lunes 09:00 a 12:00)',
      'Confirmo: Juan Pérez, cédula 1020304050, te escribo al 3001112233',
    ].join('\n')
    const r = filterOutgoing(text, {
      leadPhones: ['+573001112233'],
      allowedText: 'mi cédula es 1020304050',
    })
    expect(r.findings).toEqual([])
    expect(r.text).toBe(text)
  })

  it('permite la línea pública que la inmobiliaria puso en sus instrucciones', () => {
    const r = filterOutgoing('Si prefieres llama al 604 444 5566', {
      allowedText: 'Nuestra línea es 604 444 5566',
    })
    expect(r.findings).toEqual([])
  })

  it('enmascara el nombre del propietario (completo o primeras dos palabras, sin tildes)', () => {
    const owners = ['Rosa Elena Múnera', 'Carlos Mario Restrepo']
    const r = filterOutgoing('La dueña es ROSA ELENA y el otro es carlos mario restrepo.', {
      privateNames: owners,
    })
    expect(r.text).toBe(`La dueña es ${MASK} y el otro es ${MASK}.`)
    expect(r.findings.map((f) => f.kind)).toEqual(['name', 'name'])
    // Si el cliente lo escribió, no se toca; una sola palabra (p. ej. "Rosa") tampoco.
    expect(
      filterOutgoing('Hola Rosa Elena', { privateNames: owners, allowedText: 'soy rosa elena' })
        .findings,
    ).toEqual([])
    expect(filterOutgoing('Rosas rojas en Laureles', { privateNames: owners }).findings).toEqual([])
  })

  it('enmascara coordenadas exactas y credenciales', () => {
    const r = filterOutgoing(
      'Está en 6.2442031, -75.5812119. Token bt1.eyJhbGciOiJIUzI1NiJ9abc.abcdefghijklmnopqrstu ' +
        'clave sk_live_abcdefghijkl y Bearer abcdefghijklmnopqrstuvwx',
    )
    expect(r.text).not.toMatch(/6\.2442031|sk_live|Bearer abc|bt1\./)
    expect(new Set(r.findings.map((f) => f.kind))).toEqual(new Set(['coordinates', 'secret']))
  })
})

describe('credencial del turno', () => {
  const scope = { tenantId: T, leadId: L, conversationId: C, phone: '+573001112233' }

  it('firma y verifica el alcance', () => {
    const now = new Date()
    const tok = mintTurnToken(SECRET, scope, now)
    expect(verifyTurnToken(SECRET, tok, now)).toMatchObject(scope)
  })

  it('rechaza manipulada, de otra clave, vencida o mal formada', () => {
    const now = new Date()
    const tok = mintTurnToken(SECRET, scope, now)
    const [p, body, mac] = tok.split('.')
    const forged = Buffer.from(
      JSON.stringify({ ...scope, leadId: '44444444-4444-4444-8444-444444444444', exp: 9e9 }),
    ).toString('base64url')
    expect(verifyTurnToken(SECRET, `${p}.${forged}.${mac}`, now)).toBeNull()
    expect(verifyTurnToken('otra'.repeat(12), tok, now)).toBeNull()
    expect(verifyTurnToken(SECRET, tok, new Date(now.getTime() + 16 * 60_000))).toBeNull()
    expect(verifyTurnToken(SECRET, `${p}.${body}`, now)).toBeNull()
    expect(verifyTurnToken(SECRET, 'basura', now)).toBeNull()
  })

  it('Lista de asistentes: la cédula dictada por el cliente sale completa y la lista intacta', () => {
    const reply =
      'Sí, Daniel ✅ Las tengo así:\n1) Andrés Pérez Morales – CC 103249518\n2) Angie Palacio – CC 1032498314\nSi algún dígito está mal me dices.'
    const { text, findings } = filterOutgoing(reply, {
      allowedText:
        'mi cédula es 1032-495-18 y mi acompañante es Angie Palacio, su cédula es 1032-498-314',
    })
    expect(text).toBe(reply)
    expect(findings).toEqual([])
  })

  it('El número de un tercero en una lista se tapa sin comerse el número de la línea siguiente', () => {
    const { text } = filterOutgoing('1) Ana – CC 52345678\n2) Luis – CC 79876543', {
      allowedText: 'la cédula de Luis es 79876543',
    })
    expect(text).toBe('1) Ana – [dato privado]\n2) Luis – CC 79876543')
  })

  it('En la misma línea, el marcador «2)» de la lista no se pega a la cédula', () => {
    const { text } = filterOutgoing('Daniel CC 103249518 2) Angie', {
      allowedText: 'mi cédula es 1032-495-18',
    })
    expect(text).toBe('Daniel CC 103249518 2) Angie')
  })

  it('El teléfono de un tercero antes de «2)» se sigue tapando, sin perder el marcador', () => {
    const { text } = filterOutgoing('1) llama al 3001234567 2) visita', {})
    expect(text).toBe('1) llama al [dato privado] 2) visita')
  })
})
