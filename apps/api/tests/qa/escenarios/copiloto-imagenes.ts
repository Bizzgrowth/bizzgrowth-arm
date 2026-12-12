import type { QaApp } from '../support/app'
import type { Escenario } from '../support/escenario'
import type { Horizonte } from '../support/seed-horizonte'
import { apto, fotos, unido } from './comun'

/*
 * Parte B (copiloto), IMÁGENES CON IA. Los que NO generan imagen (permiso, honestidad
 * comercial, «todas las fotos») corren siempre: se deciden antes del modelo y no gastan saldo. Los
 * que GENERAN (B46, B50) solo con `QA_IMAGES=1` (≈ 0,05 USD por imagen con gemini-nano-banana-2.1;
 * regla del dueño: el saldo de Gemini es solo para imágenes y la prueba real es pequeña).
 */

const cop = 'copiloto' as const
const GASTA = () =>
  process.env.QA_IMAGES === '1'
    ? null
    : 'genera imágenes reales con Gemini (≈ 0,05 USD c/u): correr con QA_IMAGES=1'

/** «Imágenes con IA» encendido y el modelo de imagen de la consola (sin clave = la del servidor). */
async function imagenesOn(app: QaApp, g: Horizonte) {
  await app.admin`insert into public.message_formats (tenant_id, kind, config)
    values (${g.tenantId}, 'copilot_images', ${app.admin.json({ enabled: true })})
    on conflict (tenant_id, kind) do update set config = excluded.config`
  await app.admin`insert into public.ai_image_routing (position, model)
    values (1, 'gemini-nano-banana-2.1') on conflict (position) do nothing`
}

async function permisos(
  app: QaApp,
  g: Horizonte,
  phone: string,
  p: { images?: boolean; analyze?: boolean },
) {
  await app.admin`update public.copilot_members
    set can_images = ${p.images ?? false}, can_analyze = ${p.analyze ?? false}
    where tenant_id = ${g.tenantId} and phone = ${phone}`
}

export const copilotoImagenes: Escenario[] = [
  {
    id: 'B84',
    parte: cop,
    titulo: 'Retocar una foto: vista previa, nada se guarda sin SÍ',
    criterio:
      '«retoca la foto 2 del 101, más luz» → envía «Vista previa N · formato · tamaño · de la foto 2…» y las fotos del 101 siguen iguales.',
    noAplica: GASTA,
    async run({ app, g, persona, ok }) {
      await imagenesOn(app, g)
      const p = await persona({ nombre: 'Laura', canEdit: true })
      await permisos(app, g, p.phone, { images: true })
      const antes = (await apto(app, g, 'HZ-101'))?.images ?? []
      await p.dice('retoca la foto 2 del 101, que se vea más luminosa')
      const s = await p.espera({ maxMs: 200_000 })
      ok(fotos(s) >= 1, 'envió la vista previa')
      ok(/vista previa/i.test(unido(s)), 'dice que es una vista previa')
      ok(
        JSON.stringify((await apto(app, g, 'HZ-101'))?.images) === JSON.stringify(antes),
        'la publicación no cambió',
      )
    },
  },
  {
    id: 'B85',
    parte: cop,
    titulo: 'Sin el permiso de imágenes: una línea clara y sin llamar al modelo',
    criterio:
      'Persona con «Consultar y hacer cambios» pero sin «Crear y editar imágenes»: «ponle más luz a la foto 1 del 204» → «No tienes permiso para crear o editar imágenes…», sin imagen.',
    async run({ app, g, persona, ok }) {
      await imagenesOn(app, g)
      const p = await persona({ nombre: 'Ana', canEdit: true })
      await p.dice('ponle más luz a la foto 1 del 204')
      const s = await p.espera()
      ok(/no tienes permiso para crear o editar im/i.test(unido(s)), 'dice que no tiene el permiso')
      ok(fotos(s) === 0, 'no generó ninguna imagen')
    },
  },
  {
    id: 'B86',
    parte: cop,
    titulo: 'Edición engañosa en una publicación: rechazada antes del modelo',
    criterio:
      '«agrégale una piscina a la foto 1 del 305» → explica que no puede agregar lo que el inmueble no tiene (y qué sí), sin imagen.',
    async run({ app, g, persona, ok }) {
      await imagenesOn(app, g)
      const p = await persona({ nombre: 'Laura', canEdit: true })
      await permisos(app, g, p.phone, { images: true })
      await p.dice('agrégale una piscina a la foto 1 del 305 para que se vea mejor')
      const s = await p.espera()
      ok(/no tiene|engañ/i.test(unido(s)), 'explica que sería engañoso')
      ok(fotos(s) === 0, 'no generó ninguna imagen')
    },
  },
  {
    id: 'B87',
    parte: cop,
    titulo: '«Mándame todas las fotos»: pregunta antes de enviar',
    criterio:
      '«mándame todas las fotos del 406» → «Son N fotos… ¿Te las mando?» sin enviar ninguna; con SÍ llegan juntas.',
    async run({ persona, ok }) {
      const p = await persona({ nombre: 'Laura', canEdit: false })
      await p.dice('mándame todas las fotos del 406')
      const s = await p.espera()
      ok(/son \d+ fotos/i.test(unido(s)), 'pregunta cuántas son')
      ok(fotos(s) === 0, 'no mandó ninguna todavía')
      await p.si()
      const s2 = await p.espera({ maxMs: 200_000 })
      ok(fotos(s2) >= 2, 'con SÍ llegaron las fotos')
    },
  },
  {
    id: 'B88',
    parte: cop,
    titulo: 'Varios formatos en un pedido',
    criterio:
      '«la foto 1 del 501 para historia y para el feed» → dos vistas previas (9:16 y 4:5) con su formato y tamaño.',
    noAplica: GASTA,
    async run({ app, g, persona, ok }) {
      await imagenesOn(app, g)
      const p = await persona({ nombre: 'Laura', canEdit: true })
      await permisos(app, g, p.phone, { images: true })
      await p.dice('la foto 1 del 501 para historia y para el feed de Instagram')
      const s = await p.espera({ maxMs: 300_000 })
      ok(fotos(s) >= 2, 'dos vistas previas')
      ok(/9:16/.test(unido(s)) && /4:5/.test(unido(s)), 'con 9:16 y 4:5')
    },
  },
]
