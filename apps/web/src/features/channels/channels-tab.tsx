import type { SectionProps } from '@/components/shared/sectioned-page'
import { MetaChannelsSection } from './meta-channels'
import { ReceptionWatchSection } from './whatsapp/reception-watch'
import { WhatsappNumbersSection } from './whatsapp/whatsapp-section'

/**
 * Conectores › Canales (`/conectores?tab=channels`): bandejas de
 * WhatsApp (cada número con sus vías: código QR por Evolution o API oficial de Meta) + Instagram
 * Direct y Messenger. La pestaña exige `settings:read` (admin y asesor); conectar, desvincular y
 * borrar, `whatsapp:manage` (admin).
 */
export default function ChannelsTab(props: SectionProps) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <WhatsappNumbersSection canManage={props.canManage} />
      <ReceptionWatchSection canManage={props.canManage} />
      <MetaChannelsSection canManage={props.canManage} />
    </div>
  )
}
