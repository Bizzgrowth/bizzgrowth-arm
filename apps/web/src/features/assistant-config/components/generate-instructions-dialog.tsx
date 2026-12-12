import { zodResolver } from '@hookform/resolvers/zod'
import { generateBotPromptResultSchema, generateBotPromptSchema } from '@inmobiliaria/contracts'
import { useMutation } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { AlertTriangle, Sparkles, Wand2 } from 'lucide-react'
import { m } from 'motion/react'
import { useForm } from 'react-hook-form'
import type { z } from 'zod'
import { useContractPermission } from '@/components/shared/use-contract-permission'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FormField } from '@/components/ui/form-field'
import { Textarea } from '@/components/ui/textarea'
import { InlineNotice } from '@/features/settings/components/settings-section'
import { errorMessage, isNotConfigured } from '@/features/settings/form-utils'
import { api } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { ease } from '@/motion/presets'

type GenerateValues = z.infer<typeof generateBotPromptSchema>

/**
 * «Escribirlas con IA» (nodo Reglas › Instrucciones adicionales): describe la inmobiliaria y la
 * IA propone las instrucciones. NO guarda nada: se revisan en el formulario y se guardan en el
 * borrador (venía de Configuración › Asistente, ya retirada; `assistant:configure`).
 */
export default function GenerateInstructionsDialog({
  open,
  onOpenChange,
  onUse,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onUse: (text: string) => void
}) {
  const can = useContractPermission()
  const form = useForm<GenerateValues>({
    resolver: zodResolver(generateBotPromptSchema),
    defaultValues: { text: '' },
  })
  const { errors } = form.formState
  const generate = useMutation({
    mutationFn: (v: GenerateValues) =>
      api.post('/v1/tenant/bot-prompt/generate', v, { schema: generateBotPromptResultSchema }),
    meta: { silentError: true },
  })
  const close = () => {
    onOpenChange(false)
    generate.reset()
  }
  const notConfigured = generate.isError && isNotConfigured(generate.error)

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wand2 className="size-5 text-gold-foreground dark:text-gold" aria-hidden="true" />
            Escribir las instrucciones con IA
          </DialogTitle>
          <DialogDescription>
            Cuenta cómo es tu inmobiliaria: zonas, tipo de inmuebles, horarios y tono. Te proponemos
            unas instrucciones que puedes revisar antes de guardarlas.
          </DialogDescription>
        </DialogHeader>
        {generate.isSuccess ? (
          <m.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: ease.outExpo }}
            className="grid gap-2"
          >
            <span className="font-medium text-sm">Propuesta</span>
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-xl border bg-muted/40 p-4 text-xs leading-relaxed">
              {generate.data.botPrompt}
            </pre>
          </m.div>
        ) : (
          <form
            id="generate-instructions-form"
            noValidate
            // El diálogo vive dentro del formulario del nodo (portal): el envío no debe subir a él.
            onSubmit={(e) => {
              e.stopPropagation()
              void form.handleSubmit((v) => generate.mutate(v))(e)
            }}
            className="grid gap-4"
          >
            <FormField label="Tu inmobiliaria en tus palabras" error={errors.text?.message}>
              <Textarea
                rows={7}
                placeholder="Somos una inmobiliaria en Medellín especializada en arriendos en Laureles, Envigado y El Poblado. Atendemos de lunes a sábado…"
                {...form.register('text')}
              />
            </FormField>
            {notConfigured && (
              <InlineNotice
                tone="warning"
                icon={<AlertTriangle />}
                title="La IA no está configurada"
              >
                Para escribirlas automáticamente, configura un proveedor de IA
                {can('integrations:manage') ? (
                  <>
                    {' '}
                    en{' '}
                    <Link
                      to="/conectores"
                      search={{ tab: 'integrations' }}
                      className="font-medium text-primary underline-offset-4 hover:underline"
                      onClick={close}
                    >
                      Integraciones
                    </Link>
                    .
                  </>
                ) : (
                  '.'
                )}
              </InlineNotice>
            )}
            {generate.isError && !notConfigured && (
              <InlineNotice tone="destructive" icon={<AlertTriangle />} title="No se pudo generar">
                {errorMessage(generate.error)}
              </InlineNotice>
            )}
          </form>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            Cancelar
          </Button>
          {generate.isSuccess ? (
            <>
              <Button variant="ghost" onClick={() => generate.reset()}>
                Volver a intentar
              </Button>
              <Button
                onClick={() => {
                  onUse(generate.data.botPrompt)
                  toast.success('Instrucciones listas: revísalas y guarda el paso')
                  close()
                }}
              >
                Usar estas instrucciones
              </Button>
            </>
          ) : (
            <Button
              type="submit"
              form="generate-instructions-form"
              variant="gold"
              loading={generate.isPending}
            >
              <Sparkles />
              {generate.isPending ? 'Generando…' : 'Generar'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
