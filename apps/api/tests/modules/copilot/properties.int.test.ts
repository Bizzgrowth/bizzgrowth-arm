import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { notifyPhotoResults } from '../../../src/modules/copilot/photo-results'
import {
  ANA,
  addMember,
  type CopilotBench,
  copilotBench,
  GROUP_A,
  LAURA,
} from '../../support/copilot'
import { cleanupTestData } from '../../support/int-app'

/*
 * Publicaciones desde el copiloto: propuesta con antes → después, corrección en el mismo
 * hilo (actualiza LA MISMA propuesta), SÍ solo de quien la pidió y antes de 10 min, NO cancela,
 * campos no editables, nivel «solo consultar», crear una publicación (pregunta lo que falta) y
 * fotos del álbum. Todo por los servicios del panel con auditoría «desde WhatsApp por <persona>».
 */

let b: CopilotBench
let propId = ''
const refOf = (req: CopilotRunRequest, title: string) =>
  String(req.properties.find((p) => p.title === title)?.ref)

async function prop() {
  const [p] = await b.t.admin<
    { bedrooms: number; price: string; images: string[]; status: string }[]
  >`select bedrooms, price, images, status from public.properties where id = ${propId}`
  return p
}
async function actions() {
  return b.t.admin<{ status: string; payload: { ops: { kind: string }[] } }[]>`
    select status, payload from public.copilot_actions where tenant_id = ${b.A.tenantId}
      -- corregir crea otra fila y deja la anterior «reemplazada» (historial inmutable).
      and coalesce(result, '') not like 'reemplazada%' order by created_at`
}
const lastSaid = () => b.said(GROUP_A).at(-1) ?? ''

/** La IA propone cambiar estos campos del Apto 101. */
const proposeEdit = (changes: Record<string, unknown>) => (req: CopilotRunRequest) => ({
  intent: 'actions' as const,
  ops: [{ action: 'edit_property', params: { property: refOf(req, 'Apto 101'), changes } }],
})

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  await addMember(b.A.client, { name: 'Ana', phone: ANA, canEdit: true })
  await addMember(b.A.client, { name: 'Solo mira', phone: '+573001110009' })
  const [p] = await b.t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
    values (${b.A.tenantId}, 'Apto 101', 'apartment', 'sale', 300000000, 'Chía', 'Cundinamarca')
    returning id`
  propId = p?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  b.provider.clear()
  b.copilot.runs.splice(0)
  b.t.queue.clear()
  b.clock.set(new Date(Date.now() + 120_000))
  await b.t.su`delete from public.copilot_actions where tenant_id = ${b.A.tenantId}`
  await b.t.su`delete from public.copilot_messages where tenant_id = ${b.A.tenantId}`
})

describe('editar un apartamento', () => {
  it('propone antes → después, se corrige en el hilo (misma propuesta) y solo el SÍ guarda', async () => {
    b.copilot.reply = proposeEdit({ bedrooms: 2 })
    await b.receive(b.mention(b.A, 'ajústame el número de habitaciones del 101 a 2'))
    expect(lastSaid()).toContain('Habitaciones: 0 → *2*')
    expect(lastSaid()).toContain('*SÍ*')
    expect((await prop())?.bedrooms).toBe(0)

    // Corrección: la IA recibe la propuesta pendiente y devuelve la lista completa.
    b.copilot.reply = (req) => {
      expect(req.pending).not.toBeNull()
      return proposeEdit({ bedrooms: 3, price: 450000000 })(req)
    }
    await b.receive(
      b.mention(b.A, 'no, mejor 3 habitaciones y cambia también el precio a 450 millones'),
    )
    expect(lastSaid()).toContain('Habitaciones: 0 → *3*')
    expect(lastSaid()).toContain('$450.000.000')
    const pending = await actions()
    expect(pending).toHaveLength(1)
    expect(pending[0]?.status).toBe('pending')

    await b.yes(b.A)
    expect(await prop()).toMatchObject({ bedrooms: 3, price: '450000000.00' })
    expect(lastSaid()).toContain('✅ Guardado')
    expect((await actions())[0]?.status).toBe('applied')
    // Auditoría «desde WhatsApp por <persona>», por el mismo servicio del panel.
    const [audit] = await b.t.admin<
      { diff: Record<string, unknown>; actor_user_id: string | null }[]
    >`
      select diff, actor_user_id from public.audit_log
      where tenant_id = ${b.A.tenantId} and action = 'property.updated' and entity_id = ${propId}
      order by created_at desc limit 1`
    expect(audit?.diff.via).toBe('whatsapp_copilot')
    expect(String(audit?.diff.viaWhatsapp)).toContain('desde WhatsApp por Laura')
    expect(audit?.actor_user_id).toBeNull()
  })

  it('el SÍ de OTRA persona (citando el resumen) no aplica nada', async () => {
    b.copilot.reply = proposeEdit({ bedrooms: 4 })
    await b.receive(b.mention(b.A, 'pon 4 habitaciones al 101'))
    const [summary] = await b.t.admin<{ summary_message_id: string }[]>`
      select summary_message_id from public.copilot_actions where tenant_id = ${b.A.tenantId}`
    await b.receive(
      b.msg(b.A, { phone: ANA, text: 'sí', quotedId: summary?.summary_message_id ?? '' }),
    )
    expect(lastSaid()).toBe('Solo quien pidió ese cambio lo puede confirmar.')
    expect((await prop())?.bedrooms).toBe(3)
    // Un SÍ suelto de Ana no toca la propuesta de Laura.
    await b.receive(b.mention(b.A, 'sí', { phone: ANA }))
    expect(lastSaid()).toBe('No tengo nada pendiente por confirmar.')
    expect((await prop())?.bedrooms).toBe(3)
  })

  it('vencida (más de 10 min) no se aplica; el NO cancela', async () => {
    b.copilot.reply = proposeEdit({ bedrooms: 5 })
    await b.receive(b.mention(b.A, 'pon 5 habitaciones al 101'))
    b.clock.set(new Date(b.clock.now().getTime() + 11 * 60_000))
    await b.yes(b.A)
    expect(lastSaid()).toContain('ya venció')
    expect((await prop())?.bedrooms).toBe(3)

    await b.receive(b.mention(b.A, 'pon 5 habitaciones al 101'))
    await b.receive(b.mention(b.A, 'no'))
    expect(lastSaid()).toBe('Listo, no hice nada.')
    expect((await actions()).map((a) => a.status)).toEqual(['expired', 'cancelled'])
    expect((await prop())?.bedrooms).toBe(3)
  })

  it('campo no editable (fotos por id, propietario por id) → «eso se cambia en la plataforma»', async () => {
    b.copilot.reply = proposeEdit({ images: ['x.webp'], ownerId: null })
    await b.receive(b.mention(b.A, 'quita todas las fotos del 101'))
    expect(lastSaid()).toContain('plataforma')
    expect(await actions()).toEqual([])
  })

  it('dato inválido: lo dice con la validación del panel y no propone', async () => {
    b.copilot.reply = proposeEdit({ bathrooms: 1.3 })
    await b.receive(b.mention(b.A, 'ponle 1,3 baños'))
    expect(lastSaid()).toContain('Baños')
    expect(await actions()).toEqual([])
  })

  it('«solo consultar»: no recibe acciones y no puede proponer cambios', async () => {
    b.copilot.reply = proposeEdit({ bedrooms: 1 })
    await b.receive(b.mention(b.A, 'pon 1 habitación al 101', { phone: '+573001110009' }))
    // solo consultas (sin SÍ) y nunca la ficha de un propietario.
    const caps = b.copilot.runs[0]?.capabilities ?? []
    expect(caps.every((c) => c.mode === 'query')).toBe(true)
    expect(caps.map((c) => c.name)).not.toContain('owner_details')
    expect(b.copilot.runs[0]?.owners).toEqual([])
    expect(lastSaid()).toContain('Tú puedes consultar')
    expect(await actions()).toEqual([])
  })

  it('ficha: «¿qué tiene el 101?» responde los datos actuales', async () => {
    b.copilot.reply = (req) => ({ intent: 'show_property', property: refOf(req, 'Apto 101') })
    await b.receive(b.mention(b.A, '¿qué tiene el 101?'))
    expect(lastSaid()).toContain('*Apto 101*')
    expect(lastSaid()).toContain('Habitaciones: 3')
    expect(lastSaid()).toContain('$450.000.000')
  })
})

describe('publicación nueva y fotos', () => {
  const fields = {
    title: 'Apto 502',
    propertyType: 'apartment',
    operationType: 'sale',
    price: 445000000,
    city: 'Chía',
    bedrooms: 3,
    bathrooms: 2,
    totalArea: 73.5,
  }

  it('pregunta lo obligatorio que falta; con todo, muestra la ficha y crea solo con el SÍ', async () => {
    b.copilot.reply = () => ({
      intent: 'actions',
      ops: [{ action: 'create_property', params: { fields } }],
    })
    await b.receive(
      b.mention(
        b.A,
        'publica un apartamento nuevo: Apto 502, 3 hab, 2 baños, 73,5 m², $445.000.000, Chía',
      ),
    )
    expect(lastSaid()).toContain('el departamento')
    expect(await actions()).toEqual([])

    b.copilot.reply = () => ({
      intent: 'actions',
      ops: [
        { action: 'create_property', params: { fields: { ...fields, state: 'Cundinamarca' } } },
      ],
    })
    await b.receive(b.mention(b.A, 'Cundinamarca'))
    expect(lastSaid()).toContain('Publicación nueva: *Apto 502*')
    expect(lastSaid()).toContain('Estado al crearla: Activa')
    expect(lastSaid()).toContain('73,5 m²')
    await b.receive(b.mention(b.A, 'no'))
    const none = await b.t.admin`select id from public.properties where title = 'Apto 502'`
    expect(none).toHaveLength(0)

    await b.receive(b.mention(b.A, 'publícalo con Cundinamarca'))
    await b.yes(b.A)
    const [created] = await b.t.admin<{ property_code: string; created_by: string | null }[]>`
      select property_code, created_by from public.properties
      where tenant_id = ${b.A.tenantId} and title = 'Apto 502'`
    expect(created?.property_code).toMatch(/^PROP-\d+/)
    expect(lastSaid()).toContain('✅ Publicada')
    await dispatchOutbox(b.t.deps)
  })

  it('fotos del álbum (sin mención) + pedido: una propuesta, se suben al confirmar', async () => {
    for (const id of ['IMG-1', 'IMG-2']) {
      await b.receive(
        b.msg(b.A, { type: 'image', text: '', mediaRef: { id, mimeType: 'image/jpeg' } }),
      )
    }
    expect(b.downloads).toEqual([])
    b.copilot.reply = (req) => {
      expect(req.message.images).toBe(2)
      return {
        intent: 'actions',
        ops: [{ action: 'add_photos', params: { property: refOf(req, 'Apto 101') } }],
      }
    }
    await b.receive(b.mention(b.A, 'agrega estas fotos al 101'))
    expect(lastSaid()).toContain('agregar 2 al final')
    expect(b.downloads).toEqual([])
    await b.yes(b.A)
    expect(b.downloads).toEqual(['IMG-1', 'IMG-2'])
    expect(lastSaid()).toContain('Fotos agregadas: 2')
    expect((await prop())?.images).toHaveLength(2)
  })

  it('producción 2026-12-05: foto sin mención + pedido que NO habla de fotos → la foto NO se suma', async () => {
    // Una foto suelta en el grupo (sin @ ni respuesta) y, segundos después, «devuélvelo a sus 2
    // habitaciones»: la foto terminó publicada en el 101. Solo cuenta si el pedido habla de fotos o
    // responde a la foto (el dueño: «debe funcionar únicamente con menciones o respuesta»).
    await b.receive(
      b.msg(b.A, {
        type: 'image',
        text: '',
        mediaRef: { id: 'IMG-SUELTA', mimeType: 'image/jpeg' },
      }),
    )
    let images = -1
    b.copilot.reply = (req) => {
      images = req.message.images
      return {
        intent: 'actions',
        ops: [
          {
            action: 'edit_property',
            params: { property: refOf(req, 'Apto 101'), changes: { bedrooms: 2 } },
          },
        ],
      }
    }
    await b.receive(b.mention(b.A, 'el 101 devuélvelo a sus 2 habitaciones'))
    expect(images).toBe(0)
    expect(lastSaid()).toContain('Habitaciones')
    expect(lastSaid()).not.toContain('Fotos')
    await b.yes(b.A)
    expect(b.downloads).not.toContain('IMG-SUELTA')
    expect((await prop())?.bedrooms).toBe(2)
  })

  it('álbum con el pie en la primera foto: las que llegan después se suman a la MISMA propuesta', async () => {
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        { action: 'add_photos', params: { property: refOf(req, 'Apto 101'), mode: 'replace' } },
      ],
    })
    await b.receive(
      b.mention(b.A, 'reemplaza las fotos del 101 por estas', {
        type: 'image',
        mediaRef: { id: 'ALB-1', mimeType: 'image/jpeg' },
      }),
    )
    expect(lastSaid()).toContain('reemplazar las 2 actuales por 1')
    for (const id of ['ALB-2', 'ALB-3']) {
      await b.receive(
        b.msg(b.A, { type: 'image', text: '', mediaRef: { id, mimeType: 'image/jpeg' } }),
      )
    }
    // El resumen se edita en el mismo mensaje (Evolution `updateMessage`).
    const edits = b.provider.sent.filter((s) => s.kind === 'edit')
    expect(edits.at(-1)?.text).toContain('reemplazar las 2 actuales por 3')
    expect(await actions()).toHaveLength(1)
    await b.yes(b.A)
    expect(b.downloads.slice(-3)).toEqual(['ALB-1', 'ALB-2', 'ALB-3'])
    expect((await prop())?.images).toHaveLength(3)
  })

  it('la moderación marca una foto como inadecuada: se avisa en el grupo de origen (photo_moderated)', async () => {
    const media = await b.t.admin<{ media_id: string; position: number }[]>`
      select media_id, position from public.copilot_media
      where tenant_id = ${b.A.tenantId} and notified_at is null order by created_at desc, position desc limit 2`
    expect(media.length).toBeGreaterThanOrEqual(2)
    const [bad, good] = media
    // Lo que hace el servicio `media` al terminar: una publicada, otra oculta por el filtro.
    await b.t
      .admin`update public.property_media set status = 'ready', moderation_status = 'rejected',
      blocks_publication = true where id = ${bad?.media_id ?? ''}`
    await b.t
      .admin`update public.property_media set status = 'ready', moderation_status = 'approved'
      where id = ${good?.media_id ?? ''}`
    b.provider.clear()
    await notifyPhotoResults(b.t.deps, b.clock.now())
    expect(lastSaid()).toContain(
      `La foto ${bad?.position} del *Apto 101* no se publicó: el filtro de imágenes la marcó como inadecuada.`,
    )
    expect(lastSaid()).not.toContain(`La foto ${good?.position} `)
    const [log] = await b.t.admin<{ details: { code: string } }[]>`
      select details from public.monitor_process_logs
      where tenant_id = ${b.A.tenantId} and step = 'copilot_error' order by logged_at desc limit 1`
    expect(log?.details.code).toBe('photo_moderated')
    // No se repite el aviso.
    b.provider.clear()
    await notifyPhotoResults(b.t.deps, b.clock.now())
    expect(b.said(GROUP_A)).toEqual([])
  })
})
