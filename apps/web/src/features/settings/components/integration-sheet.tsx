import type { IntegrationStatus } from '@inmobiliaria/contracts'
import { ChevronDown, ExternalLink, Lightbulb } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { ease } from '@/motion/presets'
import type { ConfigField, IntegrationHelp } from '../integration-fields'
import { type SmtpPreset, smtpPresetFor } from '../integration-presets'
import { useIntegrationForm } from '../use-integration-form'
import { DataNote } from './data-note'
import { IntegrationConfigField } from './integration-config-field'
import { IntegrationSecretFields } from './integration-secret-fields'
import { OTHER_PRESET, SmtpPresetPicker } from './smtp-preset-picker'

/**
 * Panel lateral para conectar o editar una integración con el MÍNIMO de datos: ayuda de dónde
 * conseguirlos, lo opcional marcado, lo que tiene valor por defecto en «Opciones avanzadas» y,
 * en el correo, el proveedor llena servidor y puerto. Al guardar, la tarjeta prueba la conexión.
 */
export function IntegrationSheet({
  status,
  onOpenChange,
  onSaved,
}: {
  status: IntegrationStatus | null
  onOpenChange: (open: boolean) => void
  /** Tras guardar (la pestaña lanza «Probar conexión»). */
  onSaved?: (status: IntegrationStatus) => void
}) {
  return (
    <Sheet open={status !== null} onOpenChange={onOpenChange} dirty="auto">
      <SheetContent className="w-full max-w-lg sm:max-w-lg">
        {status && (
          <IntegrationForm
            key={status.kind}
            status={status}
            onDone={() => onOpenChange(false)}
            onSaved={(s) => {
              onSaved?.(s)
              onOpenChange(false)
            }}
          />
        )}
      </SheetContent>
    </Sheet>
  )
}

function HelpBox({ help }: { help: IntegrationHelp }) {
  return (
    <div className="flex items-start gap-2.5 rounded-xl bg-primary/6 px-3 py-2.5 text-xs leading-relaxed dark:bg-primary/12">
      <Lightbulb className="mt-px size-4 shrink-0 text-primary" aria-hidden="true" />
      <div className="grid gap-1">
        <p>{help.text}</p>
        {help.href && (
          <a
            href={help.href}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-1 justify-self-start font-medium text-primary underline-offset-4 hover:underline"
          >
            {help.linkLabel ?? 'Abrir'}
            <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        )}
      </div>
    </div>
  )
}

function IntegrationForm({
  status,
  onDone,
  onSaved,
}: {
  status: IntegrationStatus
  onDone: () => void
  onSaved: (s: IntegrationStatus) => void
}) {
  const id = useId()
  const form = useIntegrationForm(status, onSaved)
  const { meta, config, errors } = form
  const isEmail = status.kind === 'email'
  const [preset, setPreset] = useState<string | null>(() => {
    if (!isEmail) return null
    return smtpPresetFor(status.config.host)?.id ?? (status.config.host ? OTHER_PRESET : null)
  })
  const advancedFields = meta.config.filter((f) => f.advanced)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  // Un error en un campo avanzado lo deja a la vista.
  const showAdvanced = advancedOpen || advancedFields.some((f) => errors[f.key])
  // Con un proveedor conocido, servidor y puerto ya están: no se muestran.
  const knownServer = isEmail && preset !== null && preset !== OTHER_PRESET
  const hidden = new Set(knownServer && !errors.host && !errors.port ? ['host', 'port'] : [])
  const basic = meta.config.filter((f) => !f.advanced && !hidden.has(f.key))

  const choosePreset = (p: SmtpPreset | null) => {
    setPreset(p?.id ?? OTHER_PRESET)
    if (!p) return
    form.setField('host', p.host)
    form.setField('port', String(p.port))
    if (p.user) form.setField('user', p.user)
  }
  const renderField = (f: ConfigField) => (
    <IntegrationConfigField
      key={f.key}
      field={f}
      fid={`${id}-cfg-${f.key}`}
      value={config[f.key]}
      error={errors[f.key]}
      onChange={(v) => form.setField(f.key, v)}
    />
  )
  const Icon = meta.icon

  return (
    <form
      onSubmit={form.submit}
      noValidate
      className="flex h-full flex-col"
      aria-label={`Configurar ${status.label}`}
    >
      <SheetHeader>
        <span className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <SheetTitle>{status.label}</SheetTitle>
        <SheetDescription>{meta.description}</SheetDescription>
        {meta.note && <DataNote text={meta.note} />}
      </SheetHeader>
      <div className="grid flex-1 content-start gap-5 overflow-y-auto px-5 pb-4">
        {meta.help && <HelpBox help={meta.help} />}
        {status.source === 'tenant' && (
          <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/30 p-3">
            <Label htmlFor={`${id}-enabled`}>Integración habilitada</Label>
            <Switch id={`${id}-enabled`} checked={form.enabled} onCheckedChange={form.setEnabled} />
          </div>
        )}

        {(basic.length > 0 || isEmail) && (
          <fieldset className="grid gap-4">
            <legend className="mb-3 font-medium text-muted-foreground text-xs uppercase tracking-wide">
              Datos de conexión
            </legend>
            {isEmail && <SmtpPresetPicker value={preset} onChange={choosePreset} />}
            {basic.map(renderField)}
          </fieldset>
        )}

        <IntegrationSecretFields
          idPrefix={id}
          fields={meta.secrets}
          saved={status.secretsSet}
          values={form.secrets}
          cleared={form.cleared}
          onChange={form.setSecret}
          onToggleClear={form.toggleClear}
        />

        {advancedFields.length > 0 && (
          <div className="grid gap-3 rounded-xl border">
            <button
              type="button"
              aria-expanded={showAdvanced}
              onClick={() => setAdvancedOpen((o) => !o)}
              className="flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left font-medium text-sm transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <span className="grid gap-0.5">
                Opciones avanzadas
                <span className="font-normal text-muted-foreground text-xs">
                  Ya tienen un valor por defecto; cámbialas solo si lo necesitas.
                </span>
              </span>
              <ChevronDown
                aria-hidden="true"
                className={cn('size-4 shrink-0 transition-transform', showAdvanced && 'rotate-180')}
              />
            </button>
            <AnimatePresence initial={false}>
              {showAdvanced && (
                <m.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{
                    height: 'auto',
                    opacity: 1,
                    transition: { duration: 0.22, ease: ease.outExpo },
                  }}
                  exit={{ height: 0, opacity: 0, transition: { duration: 0.15 } }}
                  className="overflow-hidden"
                >
                  <div className="grid gap-4 px-3 pb-3">{advancedFields.map(renderField)}</div>
                </m.div>
              )}
            </AnimatePresence>
          </div>
        )}
        {errors._form && (
          <p role="alert" className="font-medium text-destructive text-xs">
            {errors._form}
          </p>
        )}
      </div>
      <SheetFooter className="border-t sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" loading={form.saving}>
          Guardar
        </Button>
      </SheetFooter>
    </form>
  )
}
