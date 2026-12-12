import { createFileRoute } from '@tanstack/react-router'
import { DashboardPage } from '@/features/dashboard/dashboard-page'

export const Route = createFileRoute('/_app/dashboard')({
  staticData: { crumb: 'Dashboard' },
  head: () => ({ meta: [{ title: 'Dashboard · Bizzgrowth ARM' }] }),
  component: DashboardPage,
})
