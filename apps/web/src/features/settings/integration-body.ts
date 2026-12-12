import {
  INTEGRATION_UPDATE_SCHEMAS,
  type IntegrationKind,
  integrationSchemas,
} from '@inmobiliaria/contracts'
import type { z } from 'zod'

/*
 * Cuerpo de `PUT /v1/integrations/:kind` (contrato ESTRICTO por tipo, `bodyByKind`).
 * La configuración guardada puede traer claves que el tipo ya no declara (datos de versiones
 * anteriores): reenviarla tal cual haría que la API responda 400 "Campo no reconocido". Aquí se
 * conservan SOLO las claves del esquema del tipo (también dentro de los sub-objetos) y el cuerpo
 * final se valida con el esquema estricto de la ruta antes de enviarlo.
 */

type Obj = Record<string, unknown>
type Issues = z.core.$ZodIssue[]

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

/** De la salida del esquema, solo las claves que ya venían (sin los valores por defecto). */
function onlyPresent(out: unknown, input: unknown): unknown {
  if (!isObj(out) || !isObj(input)) return out
  return Object.fromEntries(
    Object.entries(out)
      .filter(([k]) => k in input)
      .map(([k, v]) => [k, onlyPresent(v, input[k])]),
  )
}

/** Configuración guardada recortada a las claves que el contrato del tipo declara. */
export function savedConfigFor(kind: IntegrationKind, config: Obj): Obj {
  const schema = integrationSchemas[kind].config
  // El esquema tolerante descarta lo no declarado en cada nivel y conserva lo válido.
  const parsed = schema.safeParse(config)
  if (parsed.success) return onlyPresent(parsed.data, config) as Obj
  // Guardado incompleto/inválido (p. ej. sin un obligatorio): al menos solo las claves conocidas.
  const keys = new Set(Object.keys(schema.shape))
  return Object.fromEntries(Object.entries(config).filter(([k]) => keys.has(k)))
}

/** Valida el cuerpo con el contrato estricto de la ruta; devuelve el cuerpo o los problemas. */
export function integrationUpdateBody(
  kind: IntegrationKind,
  body: { enabled?: boolean; config?: Obj; secrets?: Record<string, string | null> },
): { ok: true; body: Obj } | { ok: false; issues: Issues } {
  const parsed = INTEGRATION_UPDATE_SCHEMAS[kind].safeParse(body)
  if (!parsed.success) return { ok: false, issues: parsed.error.issues }
  // Se envía lo que el usuario armó (entrada), no la salida con defaults del esquema.
  return { ok: true, body }
}

/** Cambia solo `sync_enabled` (interruptor de Wasi/Notion) sin reenviar claves desconocidas. */
export function syncToggleBody(kind: IntegrationKind, config: Obj, on: boolean): Obj {
  const result = integrationUpdateBody(kind, {
    config: { ...savedConfigFor(kind, config), sync_enabled: on },
  })
  if (!result.ok)
    throw new Error('La configuración guardada no es válida: edítala y vuelve a guardar')
  return result.body
}
