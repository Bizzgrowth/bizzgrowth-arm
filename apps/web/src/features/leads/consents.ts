import {
  type ConsentChannel,
  type ConsentPurpose,
  consentRecordSchema,
} from '@inmobiliaria/contracts'
import { queryOptions } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import { leadKeys } from './queries'

/* Evidencia de autorizaciones de datos del lead: `GET /v1/leads/:id/consents`. */

export const leadConsentsQuery = (leadId: string) =>
  queryOptions({
    queryKey: [...leadKeys.detail(leadId), 'consents'] as const,
    queryFn: ({ signal }) =>
      api.get(`/v1/leads/${leadId}/consents`, {
        schema: z.object({ items: z.array(consentRecordSchema) }),
        signal,
      }),
    select: (d) => d.items,
  })

export const CONSENT_PURPOSE_LABEL: Record<ConsentPurpose, string> = {
  portal_interest: '«Quiero que me contacten» en el portal',
  portal_visit: '«Solicitar visita» en el portal',
  portal_contact: '«Déjanos tus datos» en la página de Bizzgrowth ARM',
  partner_request: '«Publica con nosotros»',
  panel_account: 'Activación de la cuenta del panel',
  messaging_notice: 'Aviso del asistente al iniciar la conversación',
  manual_entry: 'Declarada por el equipo al registrarlo',
  revocation: 'Revocó la autorización',
  data_suppression: 'Datos suprimidos',
}

export const CONSENT_CHANNEL_LABEL: Record<ConsentChannel, string> = {
  web: 'Web',
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  messenger: 'Messenger',
  panel: 'Panel',
  api: 'API',
  import: 'Importación',
}
