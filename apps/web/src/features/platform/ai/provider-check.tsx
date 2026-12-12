import { type AiProvider, aiProviderCheckSchema } from '@inmobiliaria/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Loader2, ShieldCheck, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api-client'
import { aiProvidersQuery } from './api'

/*
 * «Comprobar»: llama de verdad al proveedor con la clave guardada (cifrada) y muestra si responde,
 * cuánto tardó y cuántos modelos ofrece. Sin jerga: «Responde» o el motivo en español.
 */

const ERRORS: Record<string, string> = {
  auth: 'La clave no es válida o fue revocada',
  no_balance: 'La cuenta no tiene saldo',
  rate_limit: 'El proveedor limitó las llamadas; intenta en un momento',
  server: 'El proveedor no está respondiendo',
  connection: 'No se pudo conectar con el proveedor',
  not_configured: 'Aún no hay clave guardada',
}

export function ProviderCheck({ provider }: { provider: AiProvider }) {
  const qc = useQueryClient()
  const check = useMutation({
    mutationFn: () =>
      api.post(`/platform/ai/providers/${provider}/check`, undefined, {
        schema: aiProviderCheckSchema,
      }),
    onSettled: () => void qc.invalidateQueries({ queryKey: aiProvidersQuery.queryKey }),
  })
  const r = check.data
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button variant="outline" size="sm" onClick={() => check.mutate()} disabled={check.isPending}>
        {check.isPending ? (
          <Loader2 className="animate-spin" aria-hidden="true" />
        ) : (
          <ShieldCheck aria-hidden="true" />
        )}
        Comprobar
      </Button>
      <span className="text-sm" aria-live="polite">
        {r?.ok ? (
          <span className="inline-flex items-center gap-1.5 text-success">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            Responde ·{' '}
            {((r.latencyMs ?? 0) / 1000).toLocaleString('es-CO', { maximumFractionDigits: 1 })} s ·{' '}
            {r.modelsCount} {r.modelsCount === 1 ? 'modelo' : 'modelos'}
          </span>
        ) : r ? (
          <span className="inline-flex items-center gap-1.5 text-destructive">
            <XCircle className="size-4" aria-hidden="true" />
            {ERRORS[r.error ?? 'connection']}
          </span>
        ) : check.isError ? (
          <span className="text-destructive">{check.error.message}</span>
        ) : null}
      </span>
    </div>
  )
}
