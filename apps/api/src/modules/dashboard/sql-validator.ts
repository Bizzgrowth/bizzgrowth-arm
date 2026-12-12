/*
 * Validador de la consulta que genera la IA para el chat del dashboard (text-to-SQL).
 * Es la PRIMERA capa; la base agrega las otras (rol `app_report` con lista blanca de tablas y
 * columnas + RLS por tenant + transacción READ ONLY + statement_timeout + LIMIT envolvente +
 * protocolo extendido = una sola sentencia; ver `db/ops/report-query.ts`).
 *
 * Reglas: una sola sentencia SELECT/WITH, sin comentarios, sin cadenas con escapes (`E''`, `$$`),
 * sin palabras de escritura/DDL/sesión, sin funciones de sistema (`pg_*`, `set_config`, `dblink`…),
 * sin esquemas internos y solo tablas de la lista blanca (o CTE definidas en la consulta).
 */

export const REPORT_TABLES = [
  'properties',
  'leads',
  'conversations',
  'messages',
  'owners',
  'owner_availability',
  'lead_property_views',
  'escalations',
  'users',
  'appointments',
] as const

export const MAX_SQL_LENGTH = 5000

export type SqlValidation = { ok: true; sql: string } | { ok: false; reason: string }

type Token =
  | { kind: 'word'; value: string; quoted: boolean }
  | { kind: 'string' }
  | { kind: 'number' }
  | { kind: 'punct'; value: string }

const FORBIDDEN_WORDS = new Set([
  'insert',
  'update',
  'delete',
  'merge',
  'upsert',
  'drop',
  'alter',
  'truncate',
  'create',
  'grant',
  'revoke',
  'execute',
  'exec',
  'copy',
  'call',
  'do',
  'set',
  'reset',
  'lock',
  'vacuum',
  'analyze',
  'refresh',
  'listen',
  'notify',
  'unlisten',
  'prepare',
  'deallocate',
  'declare',
  'fetch',
  'move',
  'close',
  'discard',
  'comment',
  'cluster',
  'reindex',
  'checkpoint',
  'load',
  'into',
  'returning',
  'recursive',
  'table',
  'nowait',
  'information_schema',
  'current_setting',
  'set_config',
  'query_to_xml',
  'table_to_xml',
  'cursor_to_xml',
  'database_to_xml',
  'schema_to_xml',
  'query_to_json',
  'xpath',
])

const FORBIDDEN_PREFIXES = ['pg_', 'lo_', 'dblink', 'txid_', 'binary_upgrade']

/** Funciones de conjunto permitidas en FROM (no leen tablas). */
const FROM_FUNCTIONS = new Set([
  'generate_series',
  'unnest',
  'jsonb_array_elements',
  'jsonb_array_elements_text',
  'jsonb_each',
  'jsonb_each_text',
  'json_array_elements',
])

/** Funciones cuya sintaxis usa FROM internamente (`extract(year from x)`). */
const FROM_IN_FUNCTION = new Set(['extract', 'substring', 'trim', 'overlay', 'position'])

const SAFE_SCHEMAS = new Set(['public'])

function tokenize(sql: string): Token[] | string {
  const tokens: Token[] = []
  let i = 0
  const n = sql.length
  while (i < n) {
    const ch = sql[i] as string
    const next = sql[i + 1]
    if (/\s/.test(ch)) {
      i++
      continue
    }
    if ((ch === '-' && next === '-') || (ch === '/' && next === '*')) {
      return 'Los comentarios SQL no están permitidos'
    }
    if (ch === '$') return 'Parámetros y cadenas con $ no están permitidos'
    if (ch === ';') return 'Solo se permite una sentencia'
    if (ch === '\\') return 'Caracteres de escape no permitidos'
    if (ch === "'") {
      const prev = tokens.at(-1)
      if (prev?.kind === 'word' && !prev.quoted && /^(e|u&|b|x|n)$/.test(prev.value)) {
        return "Cadenas especiales (E'', U&'', B'') no permitidas"
      }
      let j = i + 1
      for (;;) {
        if (j >= n) return 'Cadena sin cerrar'
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") {
            j += 2
            continue
          }
          break
        }
        j++
      }
      tokens.push({ kind: 'string' })
      i = j + 1
      continue
    }
    if (ch === '"') {
      const end = sql.indexOf('"', i + 1)
      if (end < 0) return 'Identificador sin cerrar'
      const value = sql.slice(i + 1, end)
      if (!value || value.includes('"')) return 'Identificador inválido'
      tokens.push({ kind: 'word', value: value.toLowerCase(), quoted: true })
      i = end + 1
      continue
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1
      while (j < n && /[A-Za-z0-9_]/.test(sql[j] as string)) j++
      // `U&'…'`: el & pegado a la U.
      const word = sql.slice(i, j).toLowerCase()
      if (word === 'u' && sql[j] === '&') {
        tokens.push({ kind: 'word', value: 'u&', quoted: false })
        i = j + 1
        continue
      }
      tokens.push({ kind: 'word', value: word, quoted: false })
      i = j
      continue
    }
    if (/[0-9]/.test(ch)) {
      let j = i + 1
      while (j < n && /[0-9.eE]/.test(sql[j] as string)) j++
      tokens.push({ kind: 'number' })
      i = j
      continue
    }
    tokens.push({ kind: 'punct', value: ch })
    i++
  }
  return tokens
}

const isWord = (t: Token | undefined, value?: string): t is Extract<Token, { kind: 'word' }> =>
  t?.kind === 'word' && (value === undefined || t.value === value)
const isPunct = (t: Token | undefined, value: string) => t?.kind === 'punct' && t.value === value

/** Nombres de CTE (`WITH a AS (…), b AS (…)`), en cualquier nivel. */
function cteNames(tokens: Token[]): Set<string> {
  const names = new Set<string>()
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (!isWord(t)) continue
    // `<nombre> AS (` o `<nombre> (cols) AS (` tras WITH o tras `),`
    const prev = tokens[i - 1]
    const startsCte = isWord(prev, 'with') || (isPunct(prev, ',') && isPunct(tokens[i - 2], ')'))
    if (!startsCte) continue
    let j = i + 1
    if (isPunct(tokens[j], '(')) {
      let depth = 0
      for (; j < tokens.length; j++) {
        if (isPunct(tokens[j], '(')) depth++
        else if (isPunct(tokens[j], ')') && --depth === 0) break
      }
      j++
    }
    if (isWord(tokens[j], 'as')) {
      let k = j + 1
      if (isWord(tokens[k], 'not')) k++
      if (isWord(tokens[k], 'materialized')) k++
      if (isPunct(tokens[k], '(')) names.add(t.value)
    }
  }
  return names
}

export interface ValidateOptions {
  /**
   * `false` para los roles con contactos enmascarados (SEC-07): la base sombrea las tablas con
   * CTE enmascarados (`db/ops/report-query.ts`) y `public.<tabla>` llegaría a la tabla real.
   */
  allowSchemaQualified?: boolean
}

export function validateReportSql(input: string, opts: ValidateOptions = {}): SqlValidation {
  const sql = input
    .trim()
    .replace(/;+\s*$/, '')
    .trim()
  if (!sql) return { ok: false, reason: 'Consulta vacía' }
  if (sql.length > MAX_SQL_LENGTH) return { ok: false, reason: 'Consulta demasiado larga' }
  const tokens = tokenize(sql)
  if (typeof tokens === 'string') return { ok: false, reason: tokens }
  const first = tokens[0]
  if (!isWord(first, 'select') && !isWord(first, 'with')) {
    return { ok: false, reason: 'Solo se permiten consultas SELECT' }
  }

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (!isWord(t)) continue
    if (FORBIDDEN_WORDS.has(t.value)) {
      return { ok: false, reason: `Palabra no permitida: ${t.value.toUpperCase()}` }
    }
    if (FORBIDDEN_PREFIXES.some((p) => t.value.startsWith(p))) {
      return { ok: false, reason: `Función u objeto de sistema no permitido: ${t.value}` }
    }
    if (
      opts.allowSchemaQualified === false &&
      isPunct(tokens[i + 1], '.') &&
      t.value === 'public'
    ) {
      return { ok: false, reason: 'Nombres calificados con esquema no permitidos' }
    }
    if (isPunct(tokens[i + 1], '.') && !SAFE_SCHEMAS.has(t.value)) {
      // `alias.columna` es válido; un esquema interno no.
      if (['auth', 'information_schema', 'pg_catalog', 'pg_toast'].includes(t.value)) {
        return { ok: false, reason: `Esquema no permitido: ${t.value}` }
      }
    }
    const after = tokens[i + 1]
    if (t.value === 'for' && isWord(after) && ['share', 'key', 'no'].includes(after.value)) {
      return { ok: false, reason: 'Bloqueos de filas no permitidos' }
    }
  }

  // Tablas referenciadas en FROM / JOIN (y listas `FROM a, b`).
  const ctes = cteNames(tokens)
  const allowed = new Set<string>(REPORT_TABLES)
  const parenOwner: string[] = []
  let tables = 0
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (isPunct(t, '(')) {
      const prev = tokens[i - 1]
      parenOwner.push(isWord(prev) ? prev.value : '')
      continue
    }
    if (isPunct(t, ')')) {
      parenOwner.pop()
      continue
    }
    const isFrom = isWord(t, 'from') && !FROM_IN_FUNCTION.has(parenOwner.at(-1) ?? '')
    const isJoin = isWord(t, 'join')
    if (!isFrom && !isJoin) continue
    if (isFrom && isWord(tokens[i - 1], 'distinct')) continue // IS [NOT] DISTINCT FROM
    let j = i + 1
    for (;;) {
      if (isWord(tokens[j], 'lateral') || isWord(tokens[j], 'only')) j++
      const ref = tokens[j]
      if (isPunct(ref, '(')) break // subconsulta: sus FROM se revisan en el mismo recorrido
      if (!isWord(ref)) return { ok: false, reason: 'Referencia de tabla inválida' }
      let name = ref.value
      if (isPunct(tokens[j + 1], '.')) {
        if (!SAFE_SCHEMAS.has(name)) return { ok: false, reason: `Esquema no permitido: ${name}` }
        const qualified = tokens[j + 2]
        if (!isWord(qualified)) return { ok: false, reason: 'Referencia de tabla inválida' }
        name = qualified.value
        j += 2
      }
      if (isPunct(tokens[j + 1], '(')) {
        if (!FROM_FUNCTIONS.has(name))
          return { ok: false, reason: `Función no permitida en FROM: ${name}` }
        break
      }
      if (!allowed.has(name) && !ctes.has(name)) {
        return { ok: false, reason: `Tabla no permitida: ${name}` }
      }
      if (allowed.has(name)) tables++
      // Alias opcional y, si sigue una coma en el mismo FROM, otra tabla.
      j++
      if (isWord(tokens[j], 'as')) j++
      const alias = tokens[j]
      if (isWord(alias) && !CLAUSE_WORDS.has(alias.value)) j++
      if (isFrom && isPunct(tokens[j], ',')) {
        j++
        continue
      }
      break
    }
  }
  if (tables === 0)
    return { ok: false, reason: 'La consulta debe usar al menos una tabla permitida' }
  return { ok: true, sql }
}

const CLAUSE_WORDS = new Set([
  'where',
  'join',
  'inner',
  'left',
  'right',
  'full',
  'cross',
  'natural',
  'on',
  'using',
  'group',
  'order',
  'having',
  'limit',
  'offset',
  'union',
  'intersect',
  'except',
  'window',
  'lateral',
])
