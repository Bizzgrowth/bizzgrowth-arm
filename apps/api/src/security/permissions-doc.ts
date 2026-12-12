import {
  ACTOR_LABELS,
  API_ROUTE_POLICIES,
  decideAccess,
  EXTERNAL_ROUTE_GROUPS,
  FIELD_POLICY,
  PERMISSIONS,
  type Permission,
  PLATFORM_PERMISSION_LABELS,
  PLATFORM_PERMISSIONS,
  PLATFORM_ROLE_LABELS,
  PLATFORM_ROLE_PERMISSIONS,
  PLATFORM_ROLES,
  PLATFORM_ROUTE_POLICIES,
  PUBLIC_API_OPERATIONS,
  publicApiOperationForRoute,
  publicApiRoutePattern,
  RESOURCE_LABELS,
  RESOURCE_VISIBILITY,
  RESOURCES,
  ROLE_PERMISSIONS,
  USER_ROLES,
  type UserRole,
} from '@inmobiliaria/contracts'

/*
 * Genera las tablas de docs/seguridad/PERMISOS.md DESDE la matriz (no se escriben a mano).
 * Un test (permissions-doc.test.ts) falla si el documento no coincide con la matriz.
 * Regenerar (en apps/api): `WRITE_PERMISOS_DOC=1 npx vitest run tests/security/permissions-doc.test.ts`.
 */

export const DOC_START =
  '<!-- matriz:inicio (generado desde packages/contracts; no editar a mano) -->'
export const DOC_END = '<!-- matriz:fin -->'

const yes = '✅'
const no = '—'

/** Permisos que alguna operación pública exige (lo único que una API key puede ejercer). */
function apiKeyPermissions(): Set<Permission> {
  const out = new Set<Permission>()
  for (const op of PUBLIC_API_OPERATIONS) {
    const p = API_ROUTE_POLICIES[`${op.method} ${publicApiRoutePattern(op)}`]
    if (p) out.add(p)
  }
  return out
}

function apiKeyCan(scope: 'read' | 'write', p: Permission): boolean {
  if (!apiKeyPermissions().has(p)) return false
  return decideAccess(scope === 'read' ? 'read_only' : 'agent', p) === 'allow'
}

const RESULT: Record<'allow' | 'hidden' | 'forbidden', string> = {
  allow: '✅',
  hidden: '404',
  forbidden: '403',
}

function routeCell(role: UserRole | 'key_read' | 'key_write', method: string, path: string) {
  const p = API_ROUTE_POLICIES[`${method} ${path}`]
  if (!p) return '?'
  if (role === 'key_read' || role === 'key_write') {
    const op = publicApiOperationForRoute(method, path)
    if (!op) return '404'
    if (role === 'key_read' && op.scope === 'write') return '403'
    return RESULT[decideAccess(role === 'key_read' ? 'read_only' : 'agent', p)]
  }
  return RESULT[decideAccess(role, p)]
}

export function renderPermissionsDoc(): string {
  const lines: string[] = [DOC_START, '']
  lines.push('### A. Recursos y permiso de visibilidad', '')
  lines.push('| Recurso | Descripción | Visible con |', '|---|---|---|')
  for (const r of RESOURCES)
    lines.push(`| \`${r}\` | ${RESOURCE_LABELS[r]} | \`${RESOURCE_VISIBILITY[r]}\` |`)

  lines.push('', '### B. Matriz actor × permiso', '')
  lines.push(
    `| Permiso | ${USER_ROLES.map((r) => ACTOR_LABELS[r]).join(' | ')} | ${ACTOR_LABELS.api_key_read} | ${ACTOR_LABELS.api_key_write} |`,
    `|---|${USER_ROLES.map(() => ':-:').join('|')}|:-:|:-:|`,
  )
  for (const p of PERMISSIONS) {
    const cells = USER_ROLES.map((r) => (ROLE_PERMISSIONS[r].includes(p) ? yes : no))
    lines.push(
      `| \`${p}\` | ${cells.join(' | ')} | ${apiKeyCan('read', p) ? yes : no} | ${apiKeyCan('write', p) ? yes : no} |`,
    )
  }

  lines.push('', '### C. Cada ruta de /v1 × actor', '')
  lines.push(
    '`✅` permitido · `403` lo ve pero no puede la acción (cuerpo genérico) · `404` no existe para ese actor (cuerpo idéntico al de una ruta inexistente). Sin sesión: `401` genérico en todas.',
    '',
  )
  lines.push(
    '| Método | Ruta | Permiso | Admin | Asesor | Solo lectura | API key read | API key write |',
    '|---|---|---|:-:|:-:|:-:|:-:|:-:|',
  )
  const keys = Object.keys(API_ROUTE_POLICIES).sort((a, b) => {
    const [ma, pa = ''] = a.split(' ')
    const [mb, pb = ''] = b.split(' ')
    return pa.localeCompare(pb) || (ma ?? '').localeCompare(mb ?? '')
  })
  for (const k of keys) {
    const [method = '', path = ''] = k.split(' ')
    const p = API_ROUTE_POLICIES[k]
    const cells = (['admin', 'agent', 'read_only', 'key_read', 'key_write'] as const).map((r) =>
      routeCell(r, method, path),
    )
    lines.push(`| ${method} | \`${path}\` | \`${p}\` | ${cells.join(' | ')} |`)
  }

  lines.push('', '### D. Rutas fuera de /v1 (autenticación propia)', '')
  lines.push('| Prefijo | Acceso | Descripción |', '|---|---|---|')
  for (const g of EXTERNAL_ROUTE_GROUPS) {
    lines.push(`| \`${g.path}\`${g.exact ? '' : '…'} | ${g.access} | ${g.description} |`)
  }

  lines.push('', '### E. Campos por actor (redacción en la API)', '')
  lines.push('| Ámbito | Rol | Campo | Regla |', '|---|---|---|---|')
  for (const [scope, byRole] of Object.entries(FIELD_POLICY)) {
    for (const [role, rules] of Object.entries(byRole ?? {})) {
      for (const [field, rule] of Object.entries(rules ?? {})) {
        lines.push(
          `| ${scope === '*' ? 'todas las respuestas y eventos' : `\`${scope}\``} | ${ACTOR_LABELS[role as UserRole]} | \`${field}\` | \`${rule}\` |`,
        )
      }
    }
  }
  lines.push('', '### F. Consola de plataforma (`/platform/*`, superadministración)', '')
  lines.push(
    'Rol de PLATAFORMA separado de los roles de inmobiliaria: tabla `platform_admins` (solo la CLI del servidor la escribe) + verificación en dos pasos obligatoria. Cualquier otro actor (sin sesión, Administrador/Asesor/Solo lectura de una inmobiliaria, API key) recibe el `404` genérico, idéntico al de una ruta inexistente. Superadministrador sin 2FA: `403 MFA_SETUP_REQUIRED`.',
    '',
  )
  lines.push(
    `| Permiso | Descripción | ${PLATFORM_ROLES.map((r) => PLATFORM_ROLE_LABELS[r]).join(' | ')} |`,
    `|---|---|${PLATFORM_ROLES.map(() => ':-:').join('|')}|`,
  )
  for (const p of PLATFORM_PERMISSIONS) {
    const cells = PLATFORM_ROLES.map((r) => (PLATFORM_ROLE_PERMISSIONS[r].includes(p) ? yes : no))
    lines.push(`| \`${p}\` | ${PLATFORM_PERMISSION_LABELS[p]} | ${cells.join(' | ')} |`)
  }
  lines.push(
    '',
    '| Método | Ruta | Permiso | Superadministrador | Usuarios de inmobiliaria | API key | Sin sesión |',
    '|---|---|---|:-:|:-:|:-:|:-:|',
  )
  const platformKeys = Object.keys(PLATFORM_ROUTE_POLICIES).sort((a, b) => {
    const [ma, pa = ''] = a.split(' ')
    const [mb, pb = ''] = b.split(' ')
    return pa.localeCompare(pb) || (ma ?? '').localeCompare(mb ?? '')
  })
  for (const k of platformKeys) {
    const [method = '', path = ''] = k.split(' ')
    lines.push(
      `| ${method} | \`${path}\` | \`${PLATFORM_ROUTE_POLICIES[k]}\` | ${yes} | 404 | 404 | 404 |`,
    )
  }

  lines.push('', DOC_END)
  return lines.join('\n')
}

/** Sustituye el bloque generado del documento. */
export function replaceGeneratedBlock(doc: string, block: string): string {
  const a = doc.indexOf(DOC_START)
  const b = doc.indexOf(DOC_END)
  if (a < 0 || b < 0) throw new Error('El documento no tiene los marcadores de la matriz')
  return doc.slice(0, a) + block + doc.slice(b + DOC_END.length)
}
