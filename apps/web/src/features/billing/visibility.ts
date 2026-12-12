import { useQuery } from '@tanstack/react-query'
import { billingOverviewQuery } from './api'

/**
 * ¿Ocultar la sección Facturación? Sí cuando no hay nada que mostrar: sin Stripe configurado y
 * con los límites de plan apagados (por defecto: alianza, sin planes). Solo consulta si el rol ve
 * facturación (`canSee`); mientras carga o si falla, se muestra (no se oculta por error).
 */
export function useBillingHidden(canSee: boolean): boolean {
  const q = useQuery({ ...billingOverviewQuery(), enabled: canSee })
  if (!canSee || !q.data) return false
  return !q.data.stripeConfigured && !q.data.planLimitsEnabled
}
