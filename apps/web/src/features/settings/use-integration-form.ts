import {
  type IntegrationStatus,
  integrationSchemas,
  integrationStatusSchema,
} from '@inmobiliaria/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { api, isApiError } from '@/lib/api-client'
import type { ConfigDraft } from './components/integration-config-field'
import { getPath, withPath } from './config-path'
import { issueMessage } from './form-utils'
import { integrationUpdateBody, savedConfigFor } from './integration-body'
import { type ConfigField, INTEGRATION_FIELDS } from './integration-fields'
import { settingsKeys } from './keys'

/*
 * Estado y envío del panel de una integración. Parte de lo guardado RECORTADO a las claves del
 * contrato (`savedConfigFor`): lo que no tiene campo aquí (sincronización, ciudades, mapeos) se
 * conserva y lo que el tipo ya no declara no se reenvía. El cuerpo final se valida con el
 * esquema ESTRICTO de la ruta (`integrationUpdateBody`) antes de enviarlo.
 */

type Obj = Record<string, unknown>

function initialConfig(status: IntegrationStatus): ConfigDraft {
  const out: ConfigDraft = {}
  for (const f of INTEGRATION_FIELDS[status.kind].config) {
    const v = getPath(status.config, f.key) ?? f.defaultValue
    out[f.key] = f.type === 'boolean' ? v === true : v === undefined || v === null ? '' : String(v)
  }
  return out
}

/** Valor del borrador → valor del contrato (`undefined` = el campo queda sin valor). */
function fieldValue(f: ConfigField, raw: string | boolean | undefined): unknown {
  if (f.type === 'boolean') return raw === true
  if (typeof raw !== 'string' || raw.trim() === '') return undefined
  const v = f.normalize ? f.normalize(raw) : raw.trim()
  const numeric =
    f.type === 'number' || (f.type === 'choice' && typeof f.options?.[0]?.value === 'number')
  return numeric ? Number(v) : v
}

export function useIntegrationForm(
  status: IntegrationStatus,
  onSaved: (s: IntegrationStatus) => void,
) {
  const qc = useQueryClient()
  const meta = INTEGRATION_FIELDS[status.kind]
  // Al conectar por primera vez queda habilitada; al editar se respeta lo guardado.
  const [enabled, setEnabled] = useState(status.source === 'tenant' ? status.enabled : true)
  const [config, setConfig] = useState<ConfigDraft>(() => initialConfig(status))
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [cleared, setCleared] = useState<Set<string>>(new Set())
  const [errors, setErrors] = useState<Record<string, string>>({})

  const save = useMutation({
    mutationFn: (body: Obj) =>
      api.put(`/v1/integrations/${status.kind}`, body, { schema: integrationStatusSchema }),
    meta: { successMessage: `${status.label}: configuración guardada` },
    onSuccess: (s) => {
      qc.setQueryData<{ items: IntegrationStatus[] }>(settingsKeys.integrations.list(), (d) =>
        d ? { items: d.items.map((x) => (x.kind === s.kind ? s : x)) } : d,
      )
      onSaved(s)
    },
    onError: (e) => {
      // 400 de la API con la ruta del campo (`config.host`): se marca en el campo.
      if (!isApiError(e) || !Array.isArray(e.details)) return
      const next: Record<string, string> = {}
      for (const d of e.details as { path?: unknown[]; message?: string }[]) {
        const [head, ...rest] = (d.path ?? []).map(String)
        if (head === 'config' && rest.length) next[rest.join('.')] = d.message ?? 'Valor inválido'
      }
      if (Object.keys(next).length) setErrors(next)
    },
  })

  const setField = (key: string, value: string | boolean) =>
    setConfig((x) => ({ ...x, [key]: value }))
  const setSecret = (key: string, value: string) => setSecrets((x) => ({ ...x, [key]: value }))
  const toggleClear = (key: string) =>
    setCleared((c) => {
      const next = new Set(c)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    let cfg: Obj = savedConfigFor(status.kind, status.config)
    for (const f of meta.config) cfg = withPath(cfg, f.key, fieldValue(f, config[f.key]))
    if (meta.derive) cfg = meta.derive(cfg)
    const schema = integrationSchemas[status.kind].config
    const parsed = schema.safeParse(cfg)
    if (!parsed.success) {
      // Un obligatorio vacío se omite y Zod diría "invalid_type": se toma el mensaje del
      // contrato validando con el texto vacío (p. ej. "Servidor SMTP requerido").
      const withEmpty: Obj = { ...cfg }
      for (const f of meta.config) {
        if (!f.key.includes('.') && !(f.key in withEmpty)) withEmpty[f.key] = ''
      }
      const second = schema.safeParse(withEmpty)
      const emptyMessages = new Map(
        (second.success ? [] : second.error.issues).map((i) => [i.path.map(String).join('.'), i]),
      )
      const next: Record<string, string> = {}
      for (const issue of parsed.error.issues) {
        const k = issue.path.map(String).join('.')
        const better = issue.code === 'invalid_type' ? emptyMessages.get(k) : undefined
        next[k] = issueMessage(better ?? issue)
      }
      setErrors(next)
      return
    }
    const sec: Record<string, string | null> = {}
    for (const s of meta.secrets) {
      const typed = secrets[s.key]?.trim()
      if (cleared.has(s.key)) sec[s.key] = null
      else if (typed) sec[s.key] = typed
    }
    // Secreto omitido = se conserva el guardado (contrato de PUT /v1/integrations/:kind).
    const result = integrationUpdateBody(status.kind, {
      enabled,
      config: parsed.data as Obj,
      ...(Object.keys(sec).length > 0 ? { secrets: sec } : {}),
    })
    if (!result.ok) {
      setErrors({ _form: result.issues[0]?.message ?? 'Revisa los datos' })
      return
    }
    setErrors({})
    save.mutate(result.body)
  }

  return {
    meta,
    enabled,
    setEnabled,
    config,
    setField,
    secrets,
    setSecret,
    cleared,
    toggleClear,
    errors,
    submit,
    saving: save.isPending,
  }
}
