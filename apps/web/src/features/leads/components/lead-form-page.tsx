import { leadDetailSchema } from '@inmobiliaria/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { api } from '@/lib/api-client'
import { changedFields } from '../form-schema'
import { leadDisplayName } from '../labels'
import { useCreateLead } from '../mutations'
import { leadDetailQuery, leadKeys } from '../queries'
import { LeadForm } from './lead-form'

const editRoute = getRouteApi('/_app/leads/$id/edit')

export function NewLeadPage() {
  const navigate = useNavigate()
  const create = useCreateLead()
  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6">
      <PageHeader
        title="Nuevo lead"
        description="Registra manualmente un cliente potencial que llegó por otro canal."
      />
      <LeadForm
        cancelTo={{ to: '/leads' }}
        onSubmit={async (values) => {
          // El esquema de creación ya la exige; aquí solo se estrecha el tipo.
          if (values.dataAuthorization !== true) return
          const lead = await create.mutateAsync({ ...values, dataAuthorization: true })
          await navigate({ to: '/leads/$id', params: { id: lead.id } })
        }}
      />
    </div>
  )
}

export function EditLeadPage() {
  const { id } = editRoute.useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { data: lead, isPending } = useQuery(leadDetailQuery(id))

  if (isPending) {
    return (
      <div className="mx-auto grid w-full max-w-4xl gap-6" aria-busy="true">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-64 w-full rounded-2xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    )
  }
  if (!lead) {
    return (
      <Card className="py-0">
        <EmptyState
          icon={Users}
          title="Lead no encontrado"
          actions={
            <Button variant="outline" asChild>
              <Link to="/leads">Volver a leads</Link>
            </Button>
          }
        />
      </Card>
    )
  }

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6">
      <PageHeader title="Editar lead" description={leadDisplayName(lead)} />
      <LeadForm
        lead={lead}
        cancelTo={{ to: '/leads/$id', params: { id } }}
        onSubmit={async (values) => {
          const patch = changedFields(lead, values)
          if (Object.keys(patch).length > 0) {
            const updated = await api.patch(`/v1/leads/${id}`, patch, {
              schema: leadDetailSchema,
            })
            qc.setQueryData(leadKeys.detail(id), updated)
            void qc.invalidateQueries({ queryKey: leadKeys.counts() })
            void qc.invalidateQueries({ queryKey: leadKeys.lists() })
            const { toast } = await import('@/lib/toast')
            toast.success('Cambios guardados')
          }
          await navigate({ to: '/leads/$id', params: { id } })
        }}
      />
    </div>
  )
}
