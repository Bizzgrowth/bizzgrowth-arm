import { useQuery } from '@tanstack/react-query'
import { SearchX } from 'lucide-react'
import { useState } from 'react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { AlertsSection } from './alerts-section'
import { aiProvidersQuery } from './api'
import { ChainEditor } from './chain-editor'
import { ImageModelSection } from './image-model-section'
import { InfraAlertsSection } from './infra-alerts-section'
import { type Period, periodOf } from './period'
import { ProviderCard } from './provider-card'
import { SpendPanel } from './spend-panel'

/**
 * Consola de plataforma › IA: proveedores (clave, estado, saldo en vivo y modelos),
 * cadena de respaldo, modelo para imágenes, gasto y consumo, y avisos cuando la IA falla. Todo se gestiona aquí: nada
 * queda en el código. El período elegido en «Gasto» también vale para el consumo de cada modelo.
 */
export function AiPage() {
  const providers = useQuery(aiProvidersQuery)
  const [period, setPeriod] = useState<Period>(() => periodOf('month', new Date()))
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        eyebrow="Consola de plataforma"
        title="Inteligencia artificial"
        description="Conecta los proveedores, elige los modelos y el orden de respaldo, y mira el saldo y lo que se gasta."
      />
      <section aria-labelledby="ai-providers" className="grid gap-3">
        <h2 id="ai-providers" className="sr-only">
          Proveedores
        </h2>
        {providers.isError ? (
          <Card className="py-0">
            <EmptyState
              icon={SearchX}
              title="No se pudieron cargar los proveedores"
              description={providers.error.message}
              actions={
                <Button variant="outline" onClick={() => void providers.refetch()}>
                  Reintentar
                </Button>
              }
            />
          </Card>
        ) : providers.isPending ? (
          <div className="grid gap-4 lg:grid-cols-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-56 w-full rounded-2xl" />
            ))}
          </div>
        ) : providers.data.length === 0 ? (
          <Card className="py-0">
            <EmptyState
              icon={EmployeeIaIcon}
              title="Sin proveedores"
              description="Revisa la base de datos."
            />
          </Card>
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-2">
            {providers.data.map((p) => (
              <ProviderCard key={p.provider} status={p} period={period} />
            ))}
          </div>
        )}
      </section>
      <ChainEditor providers={providers.data ?? []} />
      <ImageModelSection />
      <SpendPanel period={period} onPeriod={setPeriod} />
      <AlertsSection />
      <InfraAlertsSection />
    </div>
  )
}
