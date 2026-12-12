import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { SRC } from '../support/import-graph'

/*
 * Guarda de nomenclatura: nuestro agente de WhatsApp, Instagram y Messenger es el
 * «Empleado IA»; el chat flotante del panel es el «Asistente IA». Revisa los textos que ve una
 * persona (cadenas y texto JSX, sin comentarios) del panel, los mocks y las etiquetas de contracts:
 *  - nunca «bot» para el Empleado IA. Los bots AJENOS (antiabuso, campo trampa, reto anti-bots) se
 *    escriben de forma explícita: «bot ajeno», «anti-bots»…;
 *  - en el panel, «asistente» solo para el Asistente IA («Asistente IA», «asistente de datos»…) o
 *    como lo que lee el cliente final («asistente virtual», «asistente automático»: Ley 1581). Quedan
 *    fuera el propio chat (`features/assistant`), las páginas públicas y legales y el portal.
 * Los identificadores (`bot`, `/bot/pause`, `lead.bot_paused`, `'asistente'`) no cuentan. El comando
 * del equipo es `#ia`: `#bot` ya no existe y cuenta como «bot».
 */

const ROOT = path.resolve(SRC, '../../..')
const CONTRACTS = path.join(ROOT, 'packages/contracts/src')

const STRING = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g
const JSX_TEXT = />([^<>{}`'"]+)</g

interface Term {
  /** La palabra como palabra suelta: no dentro de identificadores, rutas ni comandos. */
  word: RegExp
  /** Menciones permitidas (se quitan antes de buscar). */
  allowed: RegExp[]
  /** Archivos fuera de la revisión (rutas relativas a la raíz del repo). */
  skip: RegExp[]
}

const BOT: Term = {
  word: /(?<![\p{L}\p{N}_\-/.<@$])bots?(?![\p{L}\p{N}_\-:])/giu,
  allowed: [
    /\bbots? ajenos?\b/giu,
    /\banti-bots\b/giu,
    // Sistemas automáticos de terceros (antispam): «bots de otras empresas», «Bot o vendedor de otra empresa».
    /\bbots? (o vendedor )?de otras? empresas?\b/giu,
  ],
  skip: [],
}

const ASISTENTE: Term = {
  word: /(?<![\p{L}\p{N}_\-/.#<@$])asistentes?(?![\p{L}\p{N}_\-:])/giu,
  allowed: [
    /\basistente IA\b/giu,
    /\basistente de (datos|IA)\b/giu,
    /\bAsistente del panel\b/gu,
    /\basistente (virtual|automático)\b/giu,
    // Cabecera del chat de WhatsApp simulado del login: es lo que ve el cliente final.
    /\bAsistente Bizzgrowth ARM\b/gu,
    // «Asistentes (N): …» son las PERSONAS que van a la visita, no el agente.
    /\bAsistentes \((\d+|\$\{[^}]+\})\)/gu,
  ],
  skip: [
    /^apps\/web\/src\/features\/assistant\//,
    /^apps\/web\/src\/features\/(public|portal|public-catalog|gyg)\//,
    /^apps\/web\/src\/public-app\//,
    /^apps\/web\/src\/features\/leads\/consents\.ts$/,
    /^packages\/contracts\/src\/legal\.ts$/,
  ],
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return sourceFiles(full)
    return /\.tsx?$/.test(name) && !name.endsWith('.gen.ts') ? [full] : []
  })
}

function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1')
}

/** Textos legibles del código: literales de cadena y texto entre etiquetas JSX. */
function visibleSegments(code: string): string[] {
  const clean = stripComments(code)
  const strings = [...clean.matchAll(STRING)].map((m) => m[0].slice(1, -1))
  const jsx = [...clean.matchAll(JSX_TEXT)].map((m) => m[1] ?? '')
  return [...strings, ...jsx]
}

/** ¿El texto usa `term` para nuestro agente de canales? */
function misnames(term: Term, text: string): boolean {
  const rest = term.allowed.reduce((t, re) => t.replace(re, ' '), text)
  return [...rest.matchAll(term.word)].some((m) => {
    // Una sola palabra en minúscula y sin espacios es una clave o un id (`'bot'`, `'asistente'`).
    const identifier = !/\s/.test(text.trim()) && m[0] === m[0].toLowerCase()
    return !identifier
  })
}

function offenders(term: Term): string[] {
  return [...sourceFiles(SRC), ...sourceFiles(CONTRACTS)].flatMap((file) => {
    const rel = path.relative(ROOT, file).split(path.sep).join('/')
    if (term.skip.some((re) => re.test(rel))) return []
    return visibleSegments(readFileSync(file, 'utf8'))
      .filter((text) => misnames(term, text))
      .map((text) => `${rel}: ${text.trim()}`)
  })
}

describe('el agente de canales es el «Empleado IA»', () => {
  it('el detector de «bot» distingue nuestro agente de los bots ajenos y de los ids', () => {
    for (const bad of [
      'Bot en pausa',
      'Pausar el bot',
      'respondió el bot',
      'Bot',
      'Bot/Humano',
      'Escribe *#bot on* para reactivarlo.',
    ])
      expect(misnames(BOT, bad), bad).toBe(true)
    for (const ok of [
      'Empleado IA en pausa',
      'Parece un bot ajeno (respuestas automáticas)',
      'Reto anti-bots opcional',
      'bot',
      'reactivate-bot',
      '/v1/leads/:id/bot/pause',
      'lead.bot_paused',
      'Escribe *#ia on* para reactivarlo.',
      'Botón principal',
    ])
      expect(misnames(BOT, ok), ok).toBe(false)
  })

  it('el detector de «asistente» deja pasar el Asistente IA y lo que lee el cliente final', () => {
    for (const bad of [
      'Asistente en pausa',
      'Devolver al asistente',
      'Conversaciones que el asistente pasó a tu equipo',
      'Asistente',
    ])
      expect(misnames(ASISTENTE, bad), bad).toBe(true)
    for (const ok of [
      'Abrir el asistente IA',
      'Asistente IA',
      'Soy tu asistente de datos.',
      'Vacío = «el asistente virtual de» y el nombre de tu inmobiliaria.',
      'asistente',
      '/asistente',
      'Asistencia confirmada',
    ])
      expect(misnames(ASISTENTE, ok), ok).toBe(false)
    // Las personas de una visita no son el agente.
    expect(misnames(ASISTENTE, 'Asistentes (2): 1) Ana – CC 123')).toBe(false)
  })

  it('ningún texto visible del panel, los mocks ni las etiquetas dice «bot»', () => {
    expect(offenders(BOT)).toEqual([])
  })

  it('en el panel, «asistente» es solo el Asistente IA (no el agente de canales)', () => {
    expect(offenders(ASISTENTE)).toEqual([])
  })
})
