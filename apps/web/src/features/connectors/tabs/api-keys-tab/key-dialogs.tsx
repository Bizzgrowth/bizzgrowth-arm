import { zodResolver } from '@hookform/resolvers/zod'
import {
  type ApiKey,
  type ApiKeyCreated,
  apiKeyCreatedSchema,
  apiKeySchema,
  PUBLIC_API_RATE_LIMITS,
} from '@inmobiliaria/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ShieldCheck } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { api } from '@/lib/api-client'
import { ease } from '@/motion/presets'
import {
  ACCESS_SCOPES,
  accessOf,
  type CreateInput,
  type CreateValues,
  createFormSchema,
  EDIT_EXPIRY,
  type EditExpiry,
  type EditInput,
  type EditValues,
  EXPIRY,
  type Expiry,
  editFormSchema,
  expiryToIso,
  KeyFields,
  key,
  type List,
  SecretReveal,
} from './key-form'

/** Diálogo con el secreto recién rotado (vive solo en estado local; se descarta al cerrar). */
export function SecretDialog({
  created,
  title,
  description,
  onClose,
}: {
  created: ApiKeyCreated | null
  title: string
  description: string
  onClose: () => void
}) {
  return (
    <Dialog open={created !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        {created && (
          <div className="grid gap-4">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <ShieldCheck className="size-5 text-success" aria-hidden="true" />
                {title}
              </DialogTitle>
              <DialogDescription>{description}</DialogDescription>
            </DialogHeader>
            <SecretReveal created={created} />
            <DialogFooter>
              <Button onClick={onClose}>Ya la copié</Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function EditApiKeyDialog({
  apiKey,
  onClose,
}: {
  apiKey: ApiKey | null
  onClose: () => void
}) {
  return (
    <Dialog open={apiKey !== null} onOpenChange={(o) => !o && onClose()} dirty="auto">
      <DialogContent className="max-w-lg">
        {apiKey && <EditApiKeyForm key={apiKey.id} apiKey={apiKey} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

function EditApiKeyForm({ apiKey, onDone }: { apiKey: ApiKey; onDone: () => void }) {
  const qc = useQueryClient()
  const form = useForm<EditInput, unknown, EditValues>({
    resolver: zodResolver(editFormSchema),
    defaultValues: {
      name: apiKey.name,
      access: accessOf(apiKey.scopes),
      rateLimitPerMinute: apiKey.rateLimitPerMinute,
      expiry: 'keep',
    },
  })
  // PATCH con SOLO lo que cambió (el contrato es un parche: lo omitido no se toca).
  const changes = (v: EditValues) => ({
    ...(v.name !== apiKey.name ? { name: v.name } : {}),
    ...(v.access !== accessOf(apiKey.scopes) ? { scopes: ACCESS_SCOPES[v.access] } : {}),
    ...(v.rateLimitPerMinute !== apiKey.rateLimitPerMinute
      ? { rateLimitPerMinute: v.rateLimitPerMinute }
      : {}),
    ...(v.expiry === 'keep' ? {} : { expiresAt: expiryToIso(v.expiry) }),
  })
  const save = useMutation({
    mutationFn: (v: EditValues) =>
      api.patch(`/v1/api-keys/${apiKey.id}`, changes(v), { schema: apiKeySchema }),
    meta: { successMessage: 'API key actualizada' },
    onSuccess: (k) => {
      qc.setQueryData<List>(key, (d) =>
        d ? { items: d.items.map((x) => (x.id === k.id ? k : x)) } : d,
      )
      onDone()
    },
  })
  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Editar API key</DialogTitle>
        <DialogDescription>
          Los cambios aplican de inmediato. El secreto no cambia (para eso, rota la clave).
        </DialogDescription>
      </DialogHeader>
      <form
        id="api-key-edit-form"
        noValidate
        onSubmit={form.handleSubmit((v) =>
          Object.keys(changes(v)).length ? save.mutate(v) : onDone(),
        )}
        className="grid gap-4"
      >
        <KeyFields form={form} expiryOptions={EDIT_EXPIRY satisfies Record<EditExpiry, string>} />
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" form="api-key-edit-form" loading={save.isPending}>
          Guardar
        </Button>
      </DialogFooter>
    </div>
  )
}

/**
 * Crear API key: al crearla, el diálogo muestra la clave UNA sola vez. La clave vive solo en
 * el estado de este diálogo (nunca en la caché de la lista) y se descarta al cerrarlo.
 */
export function CreateApiKeyDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const qc = useQueryClient()
  const [created, setCreated] = useState<ApiKeyCreated | null>(null)
  const form = useForm<CreateInput, unknown, CreateValues>({
    resolver: zodResolver(createFormSchema),
    defaultValues: {
      name: '',
      access: 'write',
      rateLimitPerMinute: PUBLIC_API_RATE_LIMITS.keyDefault,
      expiry: 'never',
    },
  })
  const create = useMutation({
    mutationFn: (v: CreateValues) =>
      api.post(
        '/v1/api-keys',
        {
          name: v.name,
          scopes: ACCESS_SCOPES[v.access],
          rateLimitPerMinute: v.rateLimitPerMinute,
          expiresAt: expiryToIso(v.expiry),
        },
        { schema: apiKeyCreatedSchema },
      ),
    onSuccess: (res) => {
      // A la lista va SIN la clave en claro.
      const { key: _secret, ...stored } = res
      qc.setQueryData<List>(key, (d) => (d ? { items: [stored, ...d.items] } : d))
      setCreated(res)
    },
  })

  const close = () => {
    onOpenChange(false)
    setCreated(null)
    form.reset()
    create.reset()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : close())}
      dirty={!created && form.formState.isDirty}
    >
      <DialogContent className="max-w-lg">
        <AnimatePresence mode="wait" initial={false}>
          {created ? (
            <m.div
              key="reveal"
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1, transition: { duration: 0.3, ease: ease.outExpo } }}
              className="grid gap-4"
            >
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <ShieldCheck className="size-5 text-success" aria-hidden="true" />
                  API key creada
                </DialogTitle>
                <DialogDescription>"{created.name}" está lista para usarse.</DialogDescription>
              </DialogHeader>
              <SecretReveal created={created} />
              <DialogFooter>
                <Button onClick={close}>Ya la copié</Button>
              </DialogFooter>
            </m.div>
          ) : (
            <m.div
              key="form"
              exit={{ opacity: 0, transition: { duration: 0.12 } }}
              className="grid gap-4"
            >
              <DialogHeader>
                <DialogTitle>Crear API key</DialogTitle>
                <DialogDescription>
                  Dale un nombre que indique dónde la usarás. Actuará en tu nombre.
                </DialogDescription>
              </DialogHeader>
              <form
                id="api-key-form"
                noValidate
                onSubmit={form.handleSubmit((v) => create.mutate(v))}
                className="grid gap-4"
              >
                <KeyFields form={form} expiryOptions={EXPIRY satisfies Record<Expiry, string>} />
              </form>
              <DialogFooter>
                <Button variant="outline" onClick={close}>
                  Cancelar
                </Button>
                <Button type="submit" form="api-key-form" loading={create.isPending}>
                  Crear API key
                </Button>
              </DialogFooter>
            </m.div>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  )
}
