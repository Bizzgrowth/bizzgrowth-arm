import { type AssistantMenusConfig, MENU_CASES } from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Eye, Info } from 'lucide-react'
import { useId } from 'react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import type { SectionProps } from '@/components/shared/sectioned-page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { SaveBar } from '@/features/settings/components/save-bar'
import { SettingsSection, TabSkeleton } from '@/features/settings/components/settings-section'
import { errorMessage } from '@/features/settings/form-utils'
import { queryKeys } from '@/lib/query-keys'
import { toast } from '@/lib/toast'
import { assistantMenusQuery, saveMenusConfig } from '../messages/api'
import { OfficialFormatBlock, QrFormatBlock } from '../messages/format-blocks'
import { MenuCaseBlock } from '../messages/menu-case-block'
import { MenuPreview } from '../messages/menu-preview'
import { type MenusForm, useMenusForm } from '../messages/use-menus-form'

/*
 * Pestaña «Mensajes» del Empleado IA: menús de opciones que el cliente PULSA (botones o
 * lista por la API oficial de Meta, menú numerado por QR) con su formato por vía y una vista
 * previa en vivo. Se guarda y aplica de inmediato (no va al borrador del flujo). Pensada por
 * bloques: las plantillas del copiloto se suman como bloques iguales.
 */

export default function MessagesTab({ canManage }: SectionProps) {
  const query = useQuery(assistantMenusQuery)
  if (query.isPending) return <TabSkeleton rows={4} />
  if (query.isError) return <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
  return (
    <MessagesForm
      key={query.data.updatedAt ?? 'default'}
      saved={query.data.config}
      canManage={canManage}
    />
  )
}

function MessagesForm({ saved, canManage }: { saved: AssistantMenusConfig; canManage: boolean }) {
  const qc = useQueryClient()
  const form = useMenusForm(saved)
  const locked = !canManage
  const previewId = `${useId()}-preview`
  const save = useMutation({
    mutationFn: saveMenusConfig,
    meta: { silentError: true },
    onSuccess: (s) => {
      qc.setQueryData(queryKeys.assistantConfig.menus(), s)
      toast.success('Mensajes guardados: aplican desde el próximo mensaje')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <form
      className="grid min-w-0 gap-6"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (!form.valid) {
          toast.error('Revisa los campos marcados: hay textos que no caben en WhatsApp')
          return
        }
        save.mutate(form.draft)
      }}
    >
      <div className="ac-messages-grid grid min-w-0 grid-cols-1 items-start gap-6">
        <div className="grid min-w-0 gap-6">
          <GeneralBlock form={form} locked={locked} />
          {/* En el celular la vista previa queda al final: un atajo para verla. */}
          <Button
            type="button"
            variant="outline"
            className="w-full lg:hidden"
            onClick={() =>
              document
                .getElementById(previewId)
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }
          >
            <Eye />
            Ver la vista previa
          </Button>
          <GroupTitle
            title="Menús de la IA de clientes"
            description="Cuándo puede ofrecer opciones y con qué texto. Solo acciones que el Empleado IA sabe hacer."
          />
          {MENU_CASES.map((c) => (
            <MenuCaseBlock key={c} menuCase={c} form={form} locked={locked} />
          ))}
          <GroupTitle
            title="Formato por conexión"
            description="Cómo se ve el menú según cómo está conectado tu WhatsApp."
          />
          <QrFormatBlock form={form} locked={locked} />
          <OfficialFormatBlock form={form} locked={locked} />
        </div>
        <aside
          id={previewId}
          className="ac-messages-preview min-w-0"
          aria-label="Vista previa del mensaje"
        >
          <MenuPreview config={form.draft} />
        </aside>
      </div>
      {canManage && <SaveBar visible={form.dirty} saving={save.isPending} onDiscard={form.reset} />}
    </form>
  )
}

function GroupTitle({ title, description }: { title: string; description: string }) {
  return (
    <div className="grid gap-1 pt-2">
      <h3 className="font-semibold text-base">{title}</h3>
      <p className="text-muted-foreground text-sm">{description}</p>
    </div>
  )
}

function GeneralBlock({ form, locked }: { form: MenusForm; locked: boolean }) {
  const id = useId()
  const { draft, setDraft } = form
  return (
    <SettingsSection
      title={
        <>
          Mensajes con opciones
          <Badge variant={draft.enabled ? 'success' : 'secondary'}>
            {draft.enabled ? 'Activos' : 'Apagados'}
          </Badge>
        </>
      }
      description="En vez de solo texto, el Empleado IA puede ofrecer opciones que el cliente pulsa o responde con un número. La elección vuelve a la conversación y se ve en la Bandeja como «Eligió: …»."
      readOnly={locked}
      contentClassName="grid gap-5"
      actions={
        <div className="flex items-center gap-2">
          <Label htmlFor={`${id}-on`} className="text-sm">
            Usar menús de opciones
          </Label>
          <Switch
            id={`${id}-on`}
            checked={draft.enabled}
            disabled={locked}
            onCheckedChange={(enabled) => setDraft((d) => ({ ...d, enabled }))}
          />
        </div>
      }
    >
      <FormField
        label="Vigencia de un menú (minutos)"
        description="Mientras esté vigente, «2» o «Ver fotos» se entienden como esa opción. Después, como texto normal."
        error={form.errorAt('expires_minutes')}
        className="max-w-xs"
      >
        <Input
          type="number"
          inputMode="numeric"
          min={10}
          max={10080}
          value={draft.expires_minutes}
          disabled={locked}
          onChange={(e) =>
            setDraft((d) => ({ ...d, expires_minutes: Number(e.target.value) || 0 }))
          }
        />
      </FormField>
      <p className="flex items-start gap-2 text-muted-foreground text-xs">
        <Info className="mt-px size-4 shrink-0 text-primary" aria-hidden="true" />
        <span>
          Por la API oficial de WhatsApp las opciones son botones (hasta 3) o una lista (hasta 10).
          Por QR WhatsApp no muestra botones: salen como un menú numerado. Las encuestas no se usan.
        </span>
      </p>
    </SettingsSection>
  )
}
