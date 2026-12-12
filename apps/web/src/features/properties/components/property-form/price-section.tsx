import { AnimatePresence, m } from 'motion/react'
import { Controller } from 'react-hook-form'
import { CurrencyInput } from '@/components/shared/currency-input'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { Checkbox } from '@/components/ui/checkbox'
import { FormField } from '@/components/ui/form-field'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { OPERATION_LABELS } from '@/lib/labels'
import { NONE, type PropertyFormApi, Section } from './form-section'

export function PriceSection({
  form,
  sale,
  rent,
}: {
  form: PropertyFormApi
  sale: boolean
  rent: boolean
}) {
  const { errors } = form.formState
  return (
    <Section
      id="precio"
      title="Operación y precio"
      description="Valores en pesos colombianos (COP)."
    >
      <Controller
        control={form.control}
        name="operationType"
        render={({ field }) => (
          <div className="flex flex-wrap items-center gap-4">
            <SegmentedControl
              label="Operación principal"
              value={field.value}
              onChange={(v) => {
                field.onChange(v)
                form.setValue(v === 'sale' ? 'isForSale' : 'isForRent', false)
              }}
              options={[
                { value: 'sale', label: OPERATION_LABELS.sale },
                { value: 'rent', label: OPERATION_LABELS.rent },
              ]}
            />
            <Controller
              control={form.control}
              name={field.value === 'sale' ? 'isForRent' : 'isForSale'}
              render={({ field: extra }) => (
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="extra-op"
                    checked={!!extra.value}
                    onCheckedChange={(c) => extra.onChange(c === true)}
                  />
                  <Label htmlFor="extra-op" className="font-normal">
                    También en {field.value === 'sale' ? 'arriendo' : 'venta'}
                  </Label>
                </div>
              )}
            />
          </div>
        )}
      />
      <div className="grid items-start gap-5 sm:grid-cols-2">
        <AnimatePresence initial={false}>
          {sale && (
            <m.div
              key="price"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
            >
              <Controller
                control={form.control}
                name="price"
                render={({ field }) => (
                  <FormField label="Precio de venta" error={errors.price?.message}>
                    <CurrencyInput
                      value={typeof field.value === 'number' ? field.value : null}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      placeholder="450.000.000"
                    />
                  </FormField>
                )}
              />
            </m.div>
          )}
          {rent && (
            <m.div
              key="rent"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
            >
              <Controller
                control={form.control}
                name="rentPrice"
                render={({ field }) => (
                  <FormField label="Canon de arriendo" error={errors.rentPrice?.message}>
                    <CurrencyInput
                      value={typeof field.value === 'number' ? field.value : null}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      suffix="/mes"
                      placeholder="2.300.000"
                    />
                  </FormField>
                )}
              />
            </m.div>
          )}
        </AnimatePresence>
        <Controller
          control={form.control}
          name="adminFee"
          render={({ field }) => (
            <FormField
              label="Administración"
              description="Mensual (opcional)"
              error={errors.adminFee?.message}
            >
              <CurrencyInput
                value={typeof field.value === 'number' ? field.value : null}
                onChange={field.onChange}
                onBlur={field.onBlur}
                suffix="/mes"
              />
            </FormField>
          )}
        />
        <Controller
          control={form.control}
          name="stratum"
          render={({ field }) => (
            <FormField label="Estrato" error={errors.stratum?.message}>
              <Select
                value={typeof field.value === 'number' ? String(field.value) : NONE}
                onValueChange={(v) => field.onChange(v === NONE ? null : Number(v))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Sin especificar</SelectItem>
                  {[1, 2, 3, 4, 5, 6].map((s) => (
                    <SelectItem key={s} value={String(s)}>
                      Estrato {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          )}
        />
      </div>
    </Section>
  )
}
