import {
  LEAD_STATUS_LABELS,
  leadCreateSchema,
  maskPhone,
  normalizePhone,
} from '@inmobiliaria/contracts'
import { and, eq, isNotNull } from 'drizzle-orm'
import { leads } from '../../../db/schema'
import { createLead } from '../../leads/service'
import { bold } from '../format'
import { dryRun } from './dry-run'
import { leadStatusKey } from './leads-list'
import { advisorOf } from './lookup'
import { type ActionDef, refuse, str } from './types'

/*
 * Crear cliente nuevo: registrar un cliente que llamó o
 * llegó por fuera de WhatsApp («registra a Pedro Gómez, 300 123 4567, interesado en el 406») con el
 * MISMO servicio del panel (Leads › Nuevo: `createLead`, permiso `leads:write`, asesor activo,
 * evidencia de autorización de datos). Como en el formulario, quien lo registra DECLARA que la
 * inmobiliaria tiene la autorización del titular (Ley 1581): el resumen lo dice y el SÍ es esa
 * declaración; por eso exige una persona vinculada a un usuario del equipo (`needsUser`: la
 * evidencia queda a nombre de ese usuario). Un celular que ya es de un cliente no crea otro.
 */

export const createLeadAction: ActionDef = {
  kind: 'create_lead',
  needsUser: true,
  description:
    'Registrar un cliente NUEVO en Leads (alguien que llamó o llegó por fuera del chat): name y phone (celular) obligatorios; email, status (nuevo, interesado…), advisor (U1…) y notes opcionales. Si ya existe, el sistema lo dice.',
  params:
    '{"name": "Pedro Gómez", "phone": "3001234567", "email": null, "status": null, "advisor": null, "notes": "le interesa el 406"}',
  async prepare(ctx, params) {
    const name = str(params.name, 120)
    const rawPhone = str(params.phone, 40)
    if (!name || !rawPhone) {
      return refuse(
        `Para registrarlo me falta ${[!name && 'su nombre', !rawPhone && 'su celular'].filter(Boolean).join(' y ')}. ¿Me lo pasas?`,
      )
    }
    const phone = normalizePhone(rawPhone)
    if (!phone) return refuse('Ese celular no parece válido. ¿Me lo repites con el indicativo?')
    const [existing] = await ctx.scope.db.read((tx) =>
      tx
        .select({ name: leads.name })
        .from(leads)
        // Un CONTACTO (el equipo le escribió y no respondió) sí se registra: el panel lo promueve.
        .where(and(eq(leads.phone, phone), isNotNull(leads.leadSince)))
        .limit(1),
    )
    if (existing) {
      return refuse(
        `Ese celular ya es de ${bold(existing.name ?? 'un cliente')} en Leads: no creé otro. Si quieres, pídeme cambiarle el estado o el asesor.`,
        'conflict',
      )
    }
    const status = params.status ? leadStatusKey(params.status) : null
    if (params.status && !status) {
      return refuse(`¿En qué estado? Puede ser: ${Object.values(LEAD_STATUS_LABELS).join(', ')}.`)
    }
    const advisor = advisorOf(ctx, params.advisor)
    if (advisor === false)
      return refuse('¿Con qué asesor? No lo encontré en el equipo.', 'not_found')
    const input = leadCreateSchema.safeParse({
      name,
      phone,
      email: str(params.email, 200) || undefined,
      notes: str(params.notes, 2000) || undefined,
      ...(status ? { status } : {}),
      ...(advisor ? { assignedTo: advisor.id } : {}),
      dataAuthorization: true,
    })
    if (!input.success) {
      return refuse(`No puedo registrarlo: ${input.error.issues[0]?.message ?? 'datos no válidos'}`)
    }
    // Mismo servicio en seco: asesor activo, contacto previo y reglas del panel antes del SÍ.
    await dryRun(ctx.scope, (s) => createLead(s, input.data))
    const d = input.data
    return {
      ok: true,
      op: {
        kind: 'create_lead',
        payload: { input: d, leadName: d.name },
        summary: [
          `🆕 Registrar cliente: ${bold(d.name ?? name)} (${maskPhone(d.phone)})`,
          `• Estado: ${LEAD_STATUS_LABELS[d.status]}`,
          `• Asesor: ${advisor ? bold(advisor.name) : '(sin asesor)'}`,
          ...(d.email ? [`• Correo: ${d.email}`] : []),
          ...(d.notes ? [`• Notas: «${d.notes}»`] : []),
          '• Al confirmar declaras que tenemos su autorización para tratar sus datos (Ley 1581), como en el formulario de Leads.',
        ],
      },
    }
  },
  async execute(ctx, p) {
    await createLead(ctx.scope, leadCreateSchema.parse(p.input))
    return `✅ Cliente registrado: ${p.leadName ?? 'nuevo cliente'}`
  },
}
