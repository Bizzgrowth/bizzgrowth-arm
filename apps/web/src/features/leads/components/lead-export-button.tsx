import { LEAD_LIST_EXPORT_MAX } from '@inmobiliaria/contracts'
import { Download } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { usePermissions } from '@/features/auth/use-permissions'
import { downloadLeadsCsv } from '../export-csv'
import type { LeadSearch } from '../search'

const notify = (kind: 'success' | 'warning' | 'error', message: string) =>
  void import('@/lib/toast').then(({ toast }) => toast[kind](message))

/**
 * «Exportar» el listado de leads a CSV con los filtros activos. Paridad con la API: solo lo
 * ve quien puede descargar el listado (`leads:export_list`: administrador y asesor).
 */
export function LeadExportButton({ search }: { search: LeadSearch }) {
  const { can } = usePermissions()
  const [busy, setBusy] = useState(false)
  if (!can('leads:export_list')) return null

  const run = async () => {
    setBusy(true)
    try {
      const { count, total } = await downloadLeadsCsv(search)
      if (total > count) {
        notify(
          'warning',
          `Se descargaron los primeros ${count.toLocaleString('es-CO')} de ${total.toLocaleString('es-CO')} leads (tope ${LEAD_LIST_EXPORT_MAX.toLocaleString('es-CO')}). Afina los filtros para el resto.`,
        )
      } else {
        notify('success', `Se descargaron ${count.toLocaleString('es-CO')} leads`)
      }
    } catch {
      notify('error', 'No se pudo descargar el listado')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Button variant="outline" onClick={() => void run()} loading={busy}>
      <Download aria-hidden="true" />
      Exportar
    </Button>
  )
}
