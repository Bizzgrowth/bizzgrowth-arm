import { Link } from '@tanstack/react-router'
import { ArrowRight, FileText, Scale } from 'lucide-react'
import type { SectionProps } from '@/components/shared/sectioned-page'
import { useContractPermission } from '@/components/shared/use-contract-permission'
import { Button } from '@/components/ui/button'
import { SettingsSection } from '../../components/settings-section'
import ExcludedSection from './excluded-section'

/**
 * Configuración › Privacidad: contactos excluidos (antes su propia pestaña) y dónde se
 * atienden los derechos de los titulares (Ley 1581). Las solicitudes son de cada persona, así que
 * se registran y se cierran en la ficha de su lead: aquí solo se explica y se enlaza.
 */
export default function PrivacyTab({ canManage }: SectionProps) {
  const can = useContractPermission()
  return (
    <div className="grid gap-6">
      <ExcludedSection canManage={canManage} />
      <SettingsSection
        title="Derechos de los titulares"
        description="Si alguien pide conocer, corregir, exportar o borrar sus datos, o revoca su autorización, se atiende desde la ficha de su lead: ahí queda el trámite con su plazo en días hábiles."
      >
        <div className="flex flex-col gap-4 rounded-xl border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span
              className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary"
              aria-hidden="true"
            >
              <Scale className="size-5" />
            </span>
            <p className="text-muted-foreground text-sm">
              Quien revoca o pide que no le escriban más queda en la lista de arriba
              automáticamente; quien pide borrar sus datos queda solo como huella, sin datos.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button asChild variant="outline">
              <a href="/aviso-de-privacidad" target="_blank" rel="noreferrer">
                <FileText />
                Aviso de privacidad
              </a>
            </Button>
            {can('leads:read') && (
              <Button asChild>
                <Link to="/leads">
                  Ir a Leads
                  <ArrowRight />
                </Link>
              </Button>
            )}
          </div>
        </div>
      </SettingsSection>
    </div>
  )
}
