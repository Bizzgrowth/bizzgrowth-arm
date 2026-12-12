import {
  ASSISTANT_NODE_SCHEMAS,
  type AssistantConfig,
  type AssistantNodeId,
  assistantConfigSchema,
} from '@inmobiliaria/contracts'
import { useCallback, useMemo, useState } from 'react'
import { isApiError } from '@/lib/api-client'

/*
 * Estado del formulario de UN nodo: valores en edición, campos cambiados y errores con las
 * MISMAS reglas que la API (esquema del nodo + reglas entre nodos de `assistantConfigSchema`,
 * p. ej. la cancelación tardía menor que el horizonte o el tope de textos libres).
 * Los errores de un campo se muestran al tocarlo o al intentar guardar.
 */

type Values = Record<string, unknown>
/** Ruta relativa al nodo (`never_say.0.text`) → mensaje; `''` = error general del nodo. */
export type NodeErrors = Record<string, string>

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function issuesToErrors(
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
  node: AssistantNodeId,
): NodeErrors {
  const out: NodeErrors = {}
  for (const issue of issues) {
    let path = issue.path.map(String)
    if (path[0] === 'values') path = path.slice(1)
    else if (path[0] === 'config') path = path.slice(1)
    if (path[0] === 'nodes' && path[1] === node) path = path.slice(2)
    else if (path[0] === 'nodes') path = []
    const key = path.join('.')
    out[key] ??= issue.message
  }
  return out
}

/** Valida los valores del nodo dentro del borrador completo. */
export function validateNode(node: AssistantNodeId, draft: AssistantConfig, values: Values) {
  const own = ASSISTANT_NODE_SCHEMAS[node].safeParse(values)
  if (!own.success) return { ok: false as const, errors: issuesToErrors(own.error.issues, node) }
  const whole = assistantConfigSchema.safeParse({
    ...draft,
    nodes: { ...draft.nodes, [node]: own.data },
  })
  if (!whole.success)
    return { ok: false as const, errors: issuesToErrors(whole.error.issues, node) }
  return { ok: true as const, data: own.data as Values, errors: {} as NodeErrors }
}

export function useNodeForm(node: AssistantNodeId, draft: AssistantConfig) {
  const initial = draft.nodes[node] as Values
  const [values, setValues] = useState<Values>(initial)
  const [touched, setTouched] = useState<Set<string>>(() => new Set())
  const [submitted, setSubmitted] = useState(false)
  const [serverErrors, setServerErrors] = useState<NodeErrors>({})

  const result = useMemo(() => validateNode(node, draft, values), [node, draft, values])
  const changedFields = useMemo(
    () => Object.keys(values).filter((k) => !same(values[k], initial[k])),
    [values, initial],
  )

  const setField = useCallback((name: string, value: unknown) => {
    setValues((v) => ({ ...v, [name]: value }))
    setTouched((t) => (t.has(name) ? t : new Set(t).add(name)))
    setServerErrors((e) => {
      const next = Object.fromEntries(Object.entries(e).filter(([k]) => k.split('.')[0] !== name))
      return Object.keys(next).length === Object.keys(e).length ? e : next
    })
  }, [])

  /** Error visible de una ruta (`field` o `field.0.sub`). */
  const errorAt = useCallback(
    (path: string): string | undefined => {
      const top = path.split('.')[0] ?? ''
      if (!submitted && !touched.has(top)) return serverErrors[path]
      return serverErrors[path] ?? result.errors[path]
    },
    [submitted, touched, result.errors, serverErrors],
  )

  /** Errores de la API (400) en su campo. */
  const applyServerError = useCallback(
    (error: unknown) => {
      if (!isApiError(error) || !Array.isArray(error.details)) return false
      const issues = (error.details as { path?: unknown; message?: unknown }[]).filter(
        (i): i is { path: PropertyKey[]; message: string } =>
          Array.isArray(i.path) && typeof i.message === 'string',
      )
      if (issues.length === 0) return false
      setServerErrors(issuesToErrors(issues, node))
      setSubmitted(true)
      return true
    },
    [node],
  )

  const reset = useCallback((next: Values) => {
    setValues(next)
    setTouched(new Set())
    setSubmitted(false)
    setServerErrors({})
  }, [])

  return {
    values,
    setField,
    setValues: (next: Values) => {
      setValues(next)
      setTouched(new Set(Object.keys(next)))
    },
    dirty: changedFields.length > 0,
    changedFields,
    valid: result.ok,
    /** Valores validados y normalizados (texto sin espacios de más) o null si hay errores. */
    parsed: result.ok ? result.data : null,
    generalError: submitted ? (serverErrors[''] ?? result.errors['']) : undefined,
    errorAt,
    markSubmitted: () => setSubmitted(true),
    applyServerError,
    reset,
  }
}
