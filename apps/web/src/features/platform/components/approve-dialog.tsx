import {
  type PartnerRequestApproveResult,
  type PartnerRequestDetail,
  partnerRequestApproveSchema,
  slugify,
} from '@inmobiliaria/contracts'
import { CheckCircle2, Link2, MailCheck } from 'lucide-react'
import { m } from 'motion/react'
import { useEffect, useId, useRef, useState } from 'react'
import { CopyButton } from '@/components/shared/copy-button'
import { PhoneField } from '@/components/shared/phone-field'
import { ResponsiveDialog } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { isApiError } from '@/lib/api-client'
import { toast } from '@/lib/toast'
import { scaleIn } from '@/motion/presets'
import { useApproveRequest } from '../api'

interface FormState {
  tenantName: string
  slug: string
  city: string
  portalEnabled: boolean
  adminFullName: string
  adminEmail: string
  adminPhone: string
  contactNumber: string
  contactIsWhatsapp: boolean
}

type Errors = Partial<Record<keyof FormState, string>>

function initialState(r: PartnerRequestDetail): FormState {
  return {
    tenantName: r.companyName,
    slug: slugify(r.companyName),
    city: r.cities.split(/[,;/]/)[0]?.trim() ?? '',
    portalEnabled: false,
    adminFullName: r.contactName,
    adminEmail: r.email,
    adminPhone: r.phone,
    // Se propone el teléfono de la solicitud; la plataforma confirma el número PÚBLICO.
    contactNumber: r.phone,
    contactIsWhatsapp: true,
  }
}

/** Errores de campo de la API (`details: [{ path: ['slug'], message }]`). */
function apiFieldErrors(e: unknown): Errors {
  if (!isApiError(e) || !Array.isArray(e.details)) return {}
  const out: Errors = {}
  for (const d of e.details as { path?: unknown[]; message?: string }[]) {
    const key = d.path?.[0]
    if (typeof key === 'string' && d.message) out[key as keyof FormState] = d.message
  }
  return out
}

/**
 * "Aprobar y crear inmobiliaria": crea el tenant y su administrador (sin contraseña) y envía la
 * invitación. Al terminar muestra el resultado (correo enviado o enlace para compartir).
 */
export function ApproveDialog({
  request,
  open,
  onOpenChange,
}: {
  request: PartnerRequestDetail
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const approve = useApproveRequest(request.id)
  const [form, setForm] = useState<FormState>(() => initialState(request))
  const [slugTouched, setSlugTouched] = useState(false)
  const [errors, setErrors] = useState<Errors>({})
  const [result, setResult] = useState<PartnerRequestApproveResult | null>(null)
  const portalId = useId()
  const waId = useId()

  // Se reinicia SOLO al abrir: tras aprobar, la solicitud se vuelve a cargar (cambia `request`)
  // y el resultado (enlace de invitación) debe seguir visible.
  const requestRef = useRef(request)
  requestRef.current = request
  useEffect(() => {
    if (!open) return
    setForm(initialState(requestRef.current))
    setSlugTouched(false)
    setErrors({})
    setResult(null)
  }, [open])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => {
      const next = { ...f, [key]: value }
      if (key === 'tenantName' && !slugTouched) next.slug = slugify(String(value))
      return next
    })
    setErrors((e) => ({ ...e, [key]: undefined }))
  }

  const submit = () => {
    const parsed = partnerRequestApproveSchema.safeParse(form)
    if (!parsed.success) {
      const next: Errors = {}
      for (const issue of parsed.error.issues) {
        const key = issue.path[0]
        if (typeof key === 'string' && !next[key as keyof FormState]) {
          next[key as keyof FormState] = issue.message
        }
      }
      setErrors(next)
      return
    }
    approve.mutate(parsed.data, {
      onSuccess: (data) => {
        setResult(data)
        toast.success(`${data.tenant.name} creada`)
      },
      onError: (e) => {
        const fields = apiFieldErrors(e)
        setErrors(fields)
        if (Object.keys(fields).length === 0) toast.error(e.message)
      },
    })
  }

  if (result) {
    const inv = result.invitation
    return (
      <ResponsiveDialog
        open={open}
        onOpenChange={onOpenChange}
        title="Inmobiliaria creada"
        description={`${result.tenant.name} ya tiene su cuenta. Su administrador activa el acceso con la invitación.`}
        footer={<Button onClick={() => onOpenChange(false)}>Listo</Button>}
      >
        <m.div variants={scaleIn} initial="hidden" animate="visible" className="grid gap-4 py-1">
          <div className="flex items-start gap-3 rounded-xl border border-success/30 bg-success/8 p-4">
            {inv.emailSent ? (
              <MailCheck className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
            )}
            <p className="min-w-0 break-words text-sm">
              {inv.emailSent ? (
                <>
                  Enviamos la invitación a <strong>{inv.email}</strong>. El enlace sirve una vez y
                  vence en 7 días; con él crea su propia contraseña (la plataforma nunca la ve).
                </>
              ) : (
                <>
                  El correo no está configurado: comparte este enlace personal con{' '}
                  <strong>{inv.email}</strong> por un canal seguro. Sirve una vez y vence en 7 días.
                </>
              )}
            </p>
          </div>
          {inv.inviteUrl && (
            <div className="flex items-center gap-2">
              <Input
                readOnly
                value={inv.inviteUrl}
                aria-label="Enlace de invitación"
                leading={<Link2 />}
              />
              <CopyButton value={inv.inviteUrl} label="Copiar enlace" />
            </div>
          )}
          <p className="text-muted-foreground text-xs">
            {result.tenant.portalEnabled
              ? 'Sus inmuebles saldrán en el portal en cuanto los publique.'
              : 'Sus inmuebles NO saldrán en el portal hasta que lo actives en Inmobiliarias.'}
          </p>
        </m.div>
      </ResponsiveDialog>
    )
  }

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(o) => {
        if (!approve.isPending) onOpenChange(o)
      }}
      title="Aprobar y crear inmobiliaria"
      description="Se crea la cuenta con un administrador invitado. Revisa los datos acordados."
      className="sm:max-w-xl"
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={approve.isPending}
          >
            Cancelar
          </Button>
          <Button onClick={submit} loading={approve.isPending}>
            <CheckCircle2 />
            Crear e invitar
          </Button>
        </>
      }
    >
      <form
        className="grid gap-5 py-1"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <fieldset className="grid gap-4">
          <legend className="mb-1 font-semibold text-muted-foreground text-xs uppercase tracking-wider">
            Inmobiliaria
          </legend>
          <FormField label="Nombre" error={errors.tenantName}>
            <Input value={form.tenantName} onChange={(e) => set('tenantName', e.target.value)} />
          </FormField>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <FormField
              label="Identificador (slug)"
              description="Su catálogo: /p/identificador"
              error={errors.slug}
            >
              <Input
                value={form.slug}
                onChange={(e) => {
                  setSlugTouched(true)
                  set('slug', e.target.value.toLowerCase())
                }}
                autoCapitalize="none"
                spellCheck={false}
              />
            </FormField>
            <FormField label="Ciudad principal" error={errors.city}>
              <Input value={form.city} onChange={(e) => set('city', e.target.value)} />
            </FormField>
          </div>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <FormField
              label="Número de contacto público"
              description="Obligatorio: sin él no se publica en el portal"
              error={errors.contactNumber}
            >
              <PhoneField value={form.contactNumber} onChange={(v) => set('contactNumber', v)} />
            </FormField>
            <div className="flex items-start justify-between gap-3 rounded-xl border bg-muted/30 p-3.5">
              <label htmlFor={waId} className="grid min-w-0 gap-0.5">
                <span className="font-medium text-sm">Tiene WhatsApp</span>
                <span className="text-muted-foreground text-xs">
                  Apagado: los interesados la llamarán por teléfono.
                </span>
              </label>
              <Switch
                id={waId}
                checked={form.contactIsWhatsapp}
                onCheckedChange={(v) => set('contactIsWhatsapp', v)}
              />
            </div>
          </div>
          <div className="flex items-start justify-between gap-4 rounded-xl border bg-muted/30 p-3.5">
            <label htmlFor={portalId} className="grid min-w-0 gap-0.5">
              <span className="font-medium text-sm">Publicar sus inmuebles en el portal</span>
              <span className="text-muted-foreground text-xs">
                Si lo dejas apagado, la cuenta funciona pero nada sale al público hasta que lo
                actives (p. ej. tras revisar su contenido).
              </span>
            </label>
            <Switch
              id={portalId}
              checked={form.portalEnabled}
              onCheckedChange={(v) => set('portalEnabled', v)}
            />
          </div>
        </fieldset>

        <fieldset className="grid gap-4">
          <legend className="mb-1 font-semibold text-muted-foreground text-xs uppercase tracking-wider">
            Administrador
          </legend>
          <FormField label="Nombre completo" error={errors.adminFullName}>
            <Input
              value={form.adminFullName}
              onChange={(e) => set('adminFullName', e.target.value)}
              autoComplete="off"
            />
          </FormField>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <FormField
              label="Correo"
              description="Recibe la invitación para crear su contraseña"
              error={errors.adminEmail}
            >
              <Input
                type="email"
                value={form.adminEmail}
                onChange={(e) => set('adminEmail', e.target.value)}
                autoComplete="off"
              />
            </FormField>
            <FormField label="Teléfono (opcional)" error={errors.adminPhone}>
              <PhoneField value={form.adminPhone} onChange={(v) => set('adminPhone', v)} />
            </FormField>
          </div>
        </fieldset>
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </ResponsiveDialog>
  )
}
