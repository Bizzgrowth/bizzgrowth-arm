import type { AiProvider } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { ExternalLink, Pencil } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { aiFxRateQuery, aiSpendQuery, useSaveFxRate } from './api'
import { spendText } from './format'
import { ymd } from './period'

/** Dónde se ve el saldo real de los proveedores que no lo exponen por API. */
const BILLING: Partial<Record<AiProvider, { name: string; url: string }>> = {
  gemini: { name: 'la facturación de Google AI Studio', url: 'https://aistudio.google.com/usage' },
  openai: {
    name: 'OpenAI (Billing)',
    url: 'https://platform.openai.com/settings/organization/billing',
  },
  anthropic: {
    name: 'la consola de Claude (Billing)',
    url: 'https://platform.claude.com/settings/billing',
  },
}

function FxDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const current = useQuery(aiFxRateQuery).data
  const save = useSaveFxRate()
  const [value, setValue] = useState(current ? String(current.usdCop) : '')
  const [error, setError] = useState<string | null>(null)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const n = Number(value.trim().replace(',', '.'))
    if (!Number.isFinite(n) || n <= 0) {
      setError('Escribe la tasa, por ejemplo 4100')
      return
    }
    save.mutate(
      { usdCop: n, rateDate: ymd(new Date()) },
      { onSuccess: () => onOpenChange(false), onError: (err) => setError(err.message) },
    )
  }
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Tasa USD → COP"
      description="Pesos por cada dólar. Se usa solo para mostrar el equivalente del gasto; no se consulta ningún servicio externo."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>
            Cancelar
          </Button>
          <Button type="submit" form="ai-fx-form" loading={save.isPending}>
            Guardar tasa
          </Button>
        </>
      }
    >
      <form id="ai-fx-form" onSubmit={submit} className="grid gap-4" noValidate>
        <FormField
          label="Pesos por dólar"
          description={
            current ? `Vigente desde el ${current.rateDate}` : 'Hoy no hay tasa: solo se ve USD'
          }
        >
          <Input
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="4100"
          />
        </FormField>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
      </form>
    </ResponsiveDialog>
  )
}

const DAY = 86_400_000

/**
 * Gasto de un proveedor sin API de saldo: hoy, este mes y desde que se conectó, calculado
 * con los precios registrados. El saldo real se mira en la facturación del proveedor.
 */
export function ProviderSpend({ provider, label }: { provider: AiProvider; label: string }) {
  const now = new Date()
  const today = ymd(now)
  const base = { provider, bucket: 'year' as const, to: today }
  const day = useQuery(aiSpendQuery({ ...base, from: today }))
  const month = useQuery(aiSpendQuery({ ...base, from: `${today.slice(0, 8)}01` }))
  const all = useQuery(aiSpendQuery({ ...base, from: ymd(new Date(now.getTime() - 1829 * DAY)) }))
  const rate = useQuery(aiFxRateQuery).data?.usdCop ?? null
  const [fx, setFx] = useState(false)
  const bill = BILLING[provider]
  const rows = [
    ['Gastado hoy', day],
    ['Gastado este mes', month],
    ['Desde que se conectó', all],
  ] as const
  return (
    <section
      className="grid gap-2 rounded-xl bg-muted/60 px-3 py-3"
      aria-label={`Gasto de ${label}`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium text-sm">Gasto registrado en esta plataforma</p>
        <Button variant="ghost" size="sm" onClick={() => setFx(true)}>
          <Pencil aria-hidden="true" />
          {rate ? 'Tasa COP' : 'Poner tasa COP'}
        </Button>
      </div>
      <dl className="grid gap-3 sm:grid-cols-3">
        {rows.map(([title, q]) => {
          const t = q.data?.totals
          const v = t ? spendText(t, rate) : null
          return (
            <div key={title} className="grid content-start gap-0.5">
              <dt className="text-muted-foreground text-xs">{title}</dt>
              {q.isPending || !v ? (
                <Skeleton className="h-6 w-24" />
              ) : (
                <dd className="grid">
                  <span
                    className={
                      v.main === 'sin precio registrado'
                        ? 'font-medium text-sm text-warning-foreground dark:text-warning'
                        : 'font-display font-semibold text-lg tabular-nums leading-tight'
                    }
                  >
                    {v.main}
                  </span>
                  {v.note && <span className="text-muted-foreground text-xs">{v.note}</span>}
                </dd>
              )}
            </div>
          )
        })}
      </dl>
      {bill && (
        <p className="text-muted-foreground text-xs">
          {label} no entrega el saldo por API: el saldo actual se consulta en{' '}
          <a
            href={bill.url}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-0.5 font-medium text-foreground underline underline-offset-2"
          >
            {bill.name}
            <ExternalLink className="size-3" aria-hidden="true" />
          </a>
          . Lo gastado fuera de esta plataforma no aparece aquí.
        </p>
      )}
      <FxDialog key={String(fx)} open={fx} onOpenChange={setFx} />
    </section>
  )
}
