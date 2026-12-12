import {
  LEGAL_COMPANY_ENV,
  LEGAL_COMPANY_LABELS,
  LEGAL_CONFIG_EMPTY,
  LEGAL_TEMPLATE_NOTE,
  type LegalCompanyField,
  type LegalConfig,
  legalCompanyMissing,
  legalCompanyValue,
  parseLegalConfig,
} from '@inmobiliaria/contracts/legal'
import { useSyncExternalStore } from 'react'
import { API_BASE } from '@/lib/env'

/*
 * Datos del operador en los textos legales. Los configura cada instalación (variables `LEGAL_*` de
 * la API) y llegan en ejecución desde `GET /public/legal-company`: el HTML pre-renderizado nace con
 * el marcador visible y, ya en el navegador, se completa con los datos reales. Nunca se inventa un
 * dato: mientras falte, se pinta «[Por completar: …]».
 */

interface LegalState {
  config: LegalConfig
  /** `true` cuando ya se leyó la configuración de la API. */
  loaded: boolean
}

const EMPTY: LegalState = { config: LEGAL_CONFIG_EMPTY, loaded: false }
let state: LegalState = EMPTY
let loading = false
const listeners = new Set<() => void>()

/** Fija la configuración (la carga de la API y las pruebas usan la misma puerta). */
export function setLegalConfig(config: LegalConfig): void {
  state = { config, loaded: true }
  for (const l of listeners) l()
}

async function loadLegalConfig(): Promise<void> {
  if (loading || state.loaded) return
  loading = true
  try {
    const res = await fetch(`${API_BASE}/public/legal-company`, {
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) return
    const body = (await res.json()) as { data?: unknown }
    setLegalConfig(parseLegalConfig(body.data))
  } catch {
    // Sin API: las páginas siguen mostrando el marcador «Por completar».
  } finally {
    loading = false
  }
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange)
  void loadLegalConfig()
  return () => {
    listeners.delete(onChange)
  }
}

export function useLegalState(): LegalState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => EMPTY,
  )
}

const markClass =
  'rounded-sm bg-warning/20 px-1 py-px font-medium text-foreground ring-1 ring-warning/50 [box-decoration-break:clone]'

/** Dato de la empresa o marcador «Por completar: …» resaltado. */
export function CompanyText({ field }: { field: LegalCompanyField }) {
  const value = legalCompanyValue(field, useLegalState().config.company)
  if (value) return <strong className="font-semibold text-foreground">{value}</strong>
  return (
    <mark data-legal-missing={field} className={markClass}>
      [Por completar: {LEGAL_COMPANY_LABELS[field]}]
    </mark>
  )
}

/** Otro dato pendiente del operador (no de la empresa), con el mismo marcador visible. */
export function PendingText({ children }: { children: string }) {
  return <mark className={markClass}>[Por completar: {children}]</mark>
}

/**
 * Nota para quien administra la instalación (el visitante final solo ve los textos): aparece
 * mientras los textos no se declaren revisados (`LEGAL_REVIEWED`) o falte algún dato de la
 * empresa, y desaparece sola cuando todo está completo.
 */
export function LegalAdminNote() {
  const { config, loaded } = useLegalState()
  if (!loaded) return null
  const missing = legalCompanyMissing(config.company)
  if (config.reviewed && missing.length === 0) return null
  return (
    <aside
      data-legal-admin-note
      aria-label="Aviso para el administrador"
      className="grid gap-1.5 rounded-xl border border-warning/50 bg-warning/10 p-4 text-foreground text-sm leading-relaxed"
    >
      <p className="font-semibold">Aviso para el administrador</p>
      {!config.reviewed && <p>{LEGAL_TEMPLATE_NOTE}</p>}
      {missing.length > 0 && (
        <p>
          Datos de la empresa por completar:{' '}
          {missing.map((f) => LEGAL_COMPANY_LABELS[f]).join('; ')}. Configúralos en la API con{' '}
          {missing.map((f) => LEGAL_COMPANY_ENV[f]).join(', ')}.
        </p>
      )}
      {!config.reviewed && (
        <p>Cuando el abogado los apruebe, define LEGAL_REVIEWED=true para ocultar este aviso.</p>
      )}
    </aside>
  )
}
