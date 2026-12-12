import type { SectionProps } from '@/components/shared/sectioned-page'
import { usePermissions } from '@/features/auth/use-permissions'
import InboxMediaSettings from '@/features/settings/tabs/inbox-tab'
import { DeletedChatsSection } from './deleted-chats-section'
import { LabelsSection } from './labels-section'
import { LimitsSection } from './limits-section'
import { QuickRepliesSection } from './quick-replies-section'

/*
 * Configuración › Bandeja: todo lo de la bandeja editable desde el CRM, nada fijo en el
 * código. El asesor ve los límites y las etiquetas en solo lectura; las respuestas rápidas las
 * usa (las edita el admin); los chats eliminados solo los ve y recupera un admin.
 */
export default function InboxSettingsTab({ canManage }: SectionProps) {
  const { can } = usePermissions()
  return (
    // `minmax(0,1fr)`: un selector con texto largo ya no ensancha la pestaña a 390 px.
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <QuickRepliesSection canManage={canManage} />
      {/* Adjuntos, fotos automáticas, notas de voz y quién elimina para todos. */}
      <InboxMediaSettings canManage={canManage} />
      <LabelsSection canManage={canManage} />
      <LimitsSection canManage={canManage} />
      {can('leads:delete') && <DeletedChatsSection />}
    </div>
  )
}
