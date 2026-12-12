import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { esAviso } from '../escenarios/comun'
import type { QaApp } from './app'
import { QA } from './config'
import { Cliente, type Linea, Persona } from './drivers'
import type { AiCall } from './runtime'
import { copilotGroup, copilotMember, type Horizonte } from './seed-horizonte'

/*
 * Marco de los escenarios: cada uno declara su CRITERIO de éxito en palabras y lo verifica
 * con comprobaciones (`ok`). El resultado (cumple / no cumple, comprobaciones, conversación,
 * llamadas a la IA y tokens) se agrega a `.cache/qa/-<id>.jsonl` al terminar cada corrida y al
 * final se escribe el resumen `.md` comparable entre corridas.
 */

export type Parte = 'clientes' | 'copiloto'

export interface Ctx {
  app: QaApp
  g: Horizonte
  /** Cliente nuevo (teléfono único; `prefijo` de otro país, p. ej. '+1305'). */
  cliente(nombre?: string, o?: { prefijo?: string }): Cliente
  /** Persona autorizada nueva del copiloto, en chat directo o en un grupo propio. */
  persona(o: {
    nombre: string
    canEdit: boolean
    grupo?: boolean
    linkAdmin?: boolean
    /** No se registra (desconocido). */
    noAutorizada?: boolean
    /** Entra al MISMO grupo que esta persona. */
    mismoGrupo?: Persona
  }): Promise<Persona>
  ok(cond: boolean, desc: string): boolean
  nota(texto: string): void
}

export interface Escenario {
  id: string
  parte: Parte
  titulo: string
  criterio: string
  critico?: boolean
  /** Motivo por el que no se puede correr aquí (se informa «no aplica»). */
  noAplica?: () => string | null
  run(ctx: Ctx): Promise<void>
}

export interface Resultado {
  id: string
  rep: number
  parte: Parte
  titulo: string
  criterio: string
  critico: boolean
  cumple: boolean | null
  checks: { desc: string; ok: boolean }[]
  notas: string[]
  conversacion: Linea[]
  ia: Omit<AiCall, 'key'>[]
  tokens: { in: number; out: number; thought: number }
  segundos: number
  /** Pasos del pipeline que no fueron «ok» (por qué se calló, se saltó o falló). */
  pasos: { step: string; status: string; details: unknown }[]
  error?: string
}

let phoneSeq = 0
let groupSeq = 0
export const resultados: Resultado[] = []
const jsonl = () => path.join(QA.outDir, `qa-${QA.runId}.jsonl`)

export async function correr(
  app: QaApp,
  g: Horizonte,
  e: Escenario,
  rep: number,
): Promise<Resultado> {
  const t0 = Date.now()
  const checks: Resultado['checks'] = []
  const notas: string[] = []
  const chats: { log: Linea[] }[] = []
  const keys = new Set<string>()
  const phones = new Set<string>()
  const ctx: Ctx = {
    app,
    g,
    cliente(nombre = 'Cliente', o = {}) {
      const phone = `${o.prefijo ?? '+57301'}${String(2140000 + ++phoneSeq).padStart(7, '0')}`
      keys.add(phone)
      phones.add(phone)
      const c = new Cliente(app, g, phone, nombre)
      chats.push(c)
      return c
    },
    async persona(o) {
      const phone = `+57302${String(2140000 + ++phoneSeq).padStart(7, '0')}`
      const nombre = `${o.nombre} ${e.id}.${rep}`
      if (!o.noAutorizada) {
        await copilotMember(g, { name: nombre, phone, canEdit: o.canEdit, linkAdmin: o.linkAdmin })
      }
      keys.add(nombre)
      phones.add(phone)
      const group = o.mismoGrupo
        ? o.mismoGrupo.group
        : o.grupo
          ? await copilotGroup(
              g,
              `120363000214${String(++groupSeq).padStart(5, '0')}@g.us`,
              `Equipo ${e.id}.${rep}`,
            )
          : null
      const p = new Persona(app, g, nombre, phone, group)
      chats.push(p)
      return p
    },
    ok(cond, desc) {
      checks.push({ desc, ok: Boolean(cond) })
      return Boolean(cond)
    },
    nota(texto) {
      notas.push(texto)
    },
  }
  let error: string | undefined
  const motivo = e.noAplica?.() ?? null
  if (motivo) notas.push(`No aplica: ${motivo}`)
  else {
    try {
      await e.run(ctx)
    } catch (err) {
      error = err instanceof Error ? (err.stack ?? err.message) : String(err)
      checks.push({
        desc: `el escenario terminó sin error (${String(err).slice(0, 160)})`,
        ok: false,
      })
    }
  }
  // Comprobaciones GENERALES de todo lo que dijo la línea (en cualquier escenario).
  if (!motivo) {
    const dichos = chats.flatMap((c) => c.log).filter((l) => l.quien === 'IA')
    const con = (re: RegExp) => dichos.filter((l) => re.test(l.texto)).length
    ctx.ok(
      // también el formato nuevo del menú en el historial y el «Sin respuesta: …» escrito.
      con(
        /\[opciones que se le ofrecieron|\[eligió la opción|\[men[uú] enviado|\[opci[oó]n del men[uú]|\(eligi[oó]:|^\s*\[?\s*(sin[ _]respuesta|no[ _]respondo)\b/i,
      ) === 0,
      'general: no filtra anotaciones internas del historial',
    )
    ctx.ok(
      con(/\[dato privado\]/) === 0,
      'general: el filtro no rompe enlaces ni textos con «[dato privado]»',
    )
    ctx.ok(
      con(
        /(¿Qué te gustaría hacer\?)[\s\S]*\1|(¿Cuál te interesa\?)[\s\S]*¿Cuál te (interesa|llama)|¿Cuál te llama la atención\?[\s\S]*¿Cuál te interesa\?/,
      ) === 0,
      'general: sin preguntas de cierre duplicadas en un mismo mensaje',
    )
    // «Te resumo: consulto apartamentos (…), citas…» en UNA línea):
    // en WhatsApp un texto largo del copiloto sin un solo salto de línea no se lee.
    if (e.parte === 'copiloto') {
      const pegados = dichos.filter((l) => l.texto.length > 280 && !l.texto.includes('\n'))
      ctx.ok(
        pegados.length === 0,
        `general: el copiloto separa en líneas lo largo (${pegados.length} de más de 280 caracteres sin salto)`,
      )
    }
    if (e.parte === 'clientes') {
      // (dueño: «todo pegado»): un mensaje largo de la IA trae al menos un salto de línea.
      // El aviso de privacidad es un texto fijo de la API (no lo escribe la IA).
      const pegados = dichos.filter(
        (l) => !esAviso(l.texto) && l.texto.length > 280 && !l.texto.includes('\n'),
      )
      ctx.ok(
        pegados.length === 0,
        `general: más de 280 caracteres con al menos un salto de línea (${pegados.length} pegados)`,
      )
    }
  }
  const ia = app.aiCalls.filter((c) => keys.has(c.key) && c.at >= t0).map(({ key: _k, ...c }) => c)
  const pasos = phones.size
    ? await app.admin<
        Resultado['pasos']
      >`select step, status, details from public.monitor_process_logs
        where tenant_id = ${g.tenantId} and status <> 'ok' and logged_at >= ${new Date(t0)}
        and phone in ${app.admin([...phones])} order by logged_at`
    : []
  const r: Resultado = {
    id: e.id,
    rep,
    parte: e.parte,
    titulo: e.titulo,
    criterio: e.criterio,
    critico: Boolean(e.critico),
    cumple: motivo ? null : checks.every((c) => c.ok),
    checks,
    notas,
    // En un grupo dos personas ven los mismos mensajes de la línea: se cuentan una vez.
    conversacion: [
      ...new Map(
        chats.flatMap((c) => c.log).map((l) => [`${l.quien}|${l.t}|${l.texto}`, l] as const),
      ).values(),
    ].sort((a, b) => a.t - b.t),
    ia,
    tokens: {
      in: ia.reduce((s, c) => s + c.tokensIn, 0),
      out: ia.reduce((s, c) => s + c.tokensOut, 0),
      thought: ia.reduce((s, c) => s + c.tokensThought, 0),
    },
    segundos: Math.round((Date.now() - t0) / 1000),
    pasos,
    ...(error ? { error } : {}),
  }
  resultados.push(r)
  mkdirSync(QA.outDir, { recursive: true })
  appendFileSync(jsonl(), `${JSON.stringify(r)}\n`)
  return r
}

const md = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ⏎ ')

/** Resumen comparable de la corrida (tabla por escenario y totales). */
export function escribirResumen(app: QaApp) {
  const rs = [...resultados].sort((a, b) => a.id.localeCompare(b.id) || a.rep - b.rep)
  const tot = app.aiCalls.reduce(
    (s, c) => ({ in: s.in + c.tokensIn, out: s.out + c.tokensOut, th: s.th + c.tokensThought }),
    { in: 0, out: 0, th: 0 },
  )
  const porTipo = new Map<string, number>()
  for (const c of app.aiCalls) porTipo.set(c.kind, (porTipo.get(c.kind) ?? 0) + 1)
  const lines = [
    `# QA — Corrida ${QA.runId} (modelo ${QA.model})`,
    '',
    `Escenarios: ${new Set(rs.map((r) => r.id)).size} · corridas: ${rs.length} · cumple: ${rs.filter((r) => r.cumple === true).length} · no cumple: ${rs.filter((r) => r.cumple === false).length} · no aplica: ${rs.filter((r) => r.cumple === null).length}`,
    `Llamadas a la IA: ${app.aiCalls.length} (${[...porTipo].map(([k, v]) => `${k} ${v}`).join(', ')}) · tokens entrada ${tot.in} · salida ${tot.out} · razonamiento ${tot.th}`,
    `Errores de trabajos: ${app.jobErrors.length}${app.jobErrors.length ? ` (${[...new Set(app.jobErrors.map((e) => `${e.name}: ${e.message.slice(0, 80)}`))].join('; ')})` : ''}`,
    '',
    '| Escenario | Rep | Cumple | Falló | Tokens (in/out) | s |',
    '|---|---|---|---|---|---|',
    ...rs.map(
      (r) =>
        `| ${r.id} ${md(r.titulo)} | ${r.rep} | ${r.cumple === null ? 'n/a' : r.cumple ? 'SÍ' : 'NO'} | ${md(
          r.checks
            .filter((c) => !c.ok)
            .map((c) => c.desc)
            .join('; '),
        )} | ${r.tokens.in}/${r.tokens.out} | ${r.segundos} |`,
    ),
    '',
    '## Conversaciones',
    '',
    ...rs.flatMap((r) => [
      `### ${r.id}.${r.rep} — ${r.titulo} (${r.cumple === null ? 'n/a' : r.cumple ? 'cumple' : 'NO cumple'})`,
      '',
      `Criterio: ${r.criterio}`,
      '',
      ...r.conversacion.map((l) => `- \`${l.t.toFixed(1)}s\` **${l.quien}**: ${md(l.texto)}`),
      ...(r.notas.length ? ['', ...r.notas.map((n) => `> ${md(n)}`)] : []),
      ...r.pasos.map(
        (p) => `> paso «${p.step}» ${p.status}: ${md(JSON.stringify(p.details)).slice(0, 300)}`,
      ),
      '',
      ...r.checks.map((c) => `- [${c.ok ? 'x' : ' '}] ${md(c.desc)}`),
      '',
    ]),
  ]
  const file = path.join(QA.outDir, `qa-${QA.runId}.md`)
  writeFileSync(file, lines.join('\n'))
  return file
}
