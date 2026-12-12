import type { SectionProps } from '@/components/shared/sectioned-page'
import { BillingPage } from '@/features/billing/billing-page'

/** Inmobiliaria › Facturación (antes en `/billing`, que ahora redirige aquí). */
export default function BillingTab(_props: SectionProps) {
  return <BillingPage embedded />
}
