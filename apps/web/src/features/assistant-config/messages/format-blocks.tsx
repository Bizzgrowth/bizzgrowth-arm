import {
  type AssistantMenusConfig,
  defaultAssistantMenusConfig,
  META_INTERACTIVE_LIMITS as L,
  MENU_QR_CLOSING_MAX,
  MENU_SEPARATOR_MAX,
} from '@inmobiliaria/contracts'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { VoiceChoiceGroup } from '../components/voice-choice-group'
import { CharCount, MessageBlock } from './message-block'
import type { MenusForm } from './use-menus-form'

/*
 * Formato de los menús por vía: QR (texto numerado: emoji o número, en lista o en línea,
 * separador y frase final) y API oficial de Meta (encabezado y pie opcionales y el botón que
 * abre la lista), con los límites reales de Meta.
 */

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function QrFormatBlock({ form, locked }: { form: MenusForm; locked: boolean }) {
  const qr = form.draft.qr
  const set = (patch: Partial<AssistantMenusConfig['qr']>) =>
    form.setDraft((d) => ({ ...d, qr: { ...d.qr, ...patch } }))
  return (
    <MessageBlock
      title="Formato por QR"
      description="Por la conexión con QR WhatsApp no muestra botones: el menú sale como texto numerado y el cliente responde con el número o con el texto de la opción."
      onRestore={() => form.restore('qr')}
      isDefault={same(qr, defaultAssistantMenusConfig().qr)}
      locked={locked}
      invalid={form.blockHasErrors('qr.')}
    >
      <VoiceChoiceGroup
        legend="Numeración"
        value={qr.numbering}
        onChange={(numbering) => set({ numbering })}
        disabled={locked}
        options={[
          { value: 'emoji', label: '1️⃣ 2️⃣ 3️⃣ Con emoji', hint: 'Más visible en el chat.' },
          { value: 'number', label: '1. 2. 3. Con números', hint: 'Más sobrio.' },
        ]}
      />
      <VoiceChoiceGroup
        legend="Distribución"
        value={qr.layout}
        onChange={(layout) => set({ layout })}
        disabled={locked}
        options={[
          { value: 'list', label: 'Una opción por línea', hint: 'Fácil de leer en el celular.' },
          { value: 'inline', label: 'Todas en una línea', hint: 'Más compacto.' },
        ]}
      />
      <div className="ac-qr-fields grid gap-4">
        <FormField
          label="Separador"
          description={qr.layout === 'inline' ? 'Entre opción y opción.' : 'Solo en una línea.'}
          error={form.errorAt('qr.separator')}
        >
          <Input
            value={qr.separator}
            maxLength={MENU_SEPARATOR_MAX}
            disabled={locked || qr.layout !== 'inline'}
            onChange={(e) => set({ separator: e.target.value })}
          />
        </FormField>
        <FormField
          label="Frase final"
          description="Vacía = sin frase. Sale en cursiva."
          error={form.errorAt('qr.closing')}
          labelAside={<CharCount value={qr.closing} max={MENU_QR_CLOSING_MAX} />}
        >
          <Input
            value={qr.closing}
            disabled={locked}
            onChange={(e) => set({ closing: e.target.value })}
          />
        </FormField>
      </div>
    </MessageBlock>
  )
}

export function OfficialFormatBlock({ form, locked }: { form: MenusForm; locked: boolean }) {
  const off = form.draft.official
  const set = (patch: Partial<AssistantMenusConfig['official']>) =>
    form.setDraft((d) => ({ ...d, official: { ...d.official, ...patch } }))
  return (
    <MessageBlock
      title="Formato por la API oficial"
      description="Con la API oficial de WhatsApp (Meta) las opciones se pulsan: hasta 3 como botones y de 4 a 10 como lista desplegable."
      onRestore={() => form.restore('official')}
      isDefault={same(off, defaultAssistantMenusConfig().official)}
      locked={locked}
      invalid={form.blockHasErrors('official.')}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Encabezado (opcional)"
          description="Va en negrita arriba del mensaje."
          error={form.errorAt('official.header')}
          labelAside={<CharCount value={off.header} max={L.header} />}
        >
          <Input
            value={off.header}
            placeholder="Sin encabezado"
            disabled={locked}
            onChange={(e) => set({ header: e.target.value })}
          />
        </FormField>
        <FormField
          label="Pie (opcional)"
          description="Texto pequeño y gris al final."
          error={form.errorAt('official.footer')}
          labelAside={<CharCount value={off.footer} max={L.footer} />}
        >
          <Input
            value={off.footer}
            placeholder="Sin pie"
            disabled={locked}
            onChange={(e) => set({ footer: e.target.value })}
          />
        </FormField>
      </div>
      <FormField
        label="Botón que abre la lista"
        description="Solo en los menús de 4 a 10 opciones (o los horarios en lista)."
        error={form.errorAt('official.list_button')}
        labelAside={<CharCount value={off.list_button} max={L.list.button} />}
        className="sm:max-w-sm"
      >
        <Input
          value={off.list_button}
          disabled={locked}
          onChange={(e) => set({ list_button: e.target.value })}
        />
      </FormField>
    </MessageBlock>
  )
}
