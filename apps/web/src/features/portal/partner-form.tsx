import type { PartnerPropertyRange } from '@inmobiliaria/contracts'
import { CONSENT_TEXTS } from '@inmobiliaria/contracts/legal'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, Loader2, ShieldCheck } from 'lucide-react'
import { type FormEvent, type ReactNode, useEffect, useId, useLayoutEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { CONSENT_REQUIRED_MESSAGE, ConsentField } from '@/features/public/consent-field'
import { isApiError } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import { publicAuthConfigQuery, sendPartnerRequest } from './api'
import { CaptchaWidget } from './captcha-widget'

/** Mismo orden que `PARTNER_PROPERTY_RANGES` de contracts (sin importar Zod en la página). */
const PARTNER_PROPERTY_RANGES = [
  '1-20',
  '21-100',
  '101-500',
  '500+',
] as const satisfies readonly PartnerPropertyRange[]
type MissingRange = Exclude<PartnerPropertyRange, (typeof PARTNER_PROPERTY_RANGES)[number]>
/** Falla al compilar si contracts agrega un rango y aquí falta. */
export const PARTNER_RANGES_COMPLETE: [MissingRange] extends [never] ? true : MissingRange = true

const RANGE_LABELS: Record<PartnerPropertyRange, string> = {
  '1-20': 'Hasta 20',
  '21-100': 'Entre 21 y 100',
  '101-500': 'Entre 101 y 500',
  '500+': 'Más de 500',
}

/** Indicativos más comunes (el número va aparte); Colombia por defecto. */
const DIAL_CODES = [
  { code: '+57', label: 'Colombia +57' },
  { code: '+1', label: 'EE. UU./Canadá +1' },
  { code: '+52', label: 'México +52' },
  { code: '+34', label: 'España +34' },
  { code: '+507', label: 'Panamá +507' },
  { code: '+593', label: 'Ecuador +593' },
  { code: '+51', label: 'Perú +51' },
  { code: '+58', label: 'Venezuela +58' },
  { code: '+56', label: 'Chile +56' },
  { code: '+54', label: 'Argentina +54' },
] as const

function Field({
  label,
  hint,
  children,
  className,
  htmlFor,
}: {
  label: string
  hint?: string
  children: ReactNode
  className?: string
  htmlFor: string
}) {
  return (
    <div className={cn('grid min-w-0 content-start gap-1.5', className)}>
      <Label htmlFor={htmlFor}>
        {label}
        {hint && <span className="font-normal text-muted-foreground"> {hint}</span>}
      </Label>
      {children}
    </div>
  )
}

/** Campos de texto del formulario (clave del estado → sufijo del id del input). */
const TEXT_FIELDS = [
  ['companyName', 'company'],
  ['nit', 'nit'],
  ['cities', 'cities'],
  ['contactName', 'name'],
  ['contactRole', 'role'],
  ['email', 'email'],
  ['phone', 'phone'],
  ['siteOrSocial', 'site'],
  ['message', 'message'],
] as const

/** Formulario de solicitud: NO pide contraseña ni crea cuenta (la plataforma la crea después). */
export function PartnerForm() {
  const id = useId()
  const f = (k: string) => `${id}-${k}`
  const configQuery = useQuery(publicAuthConfigQuery)
  const config = configQuery.data
  const [v, setV] = useState({
    companyName: '',
    nit: '',
    contactName: '',
    contactRole: '',
    email: '',
    dial: '+57',
    phone: '',
    cities: '',
    siteOrSocial: '',
    message: '',
  })
  const [range, setRange] = useState<PartnerPropertyRange | undefined>()
  const [consent, setConsent] = useState(false)
  const [consentMissing, setConsentMissing] = useState(false)
  const [trap, setTrap] = useState('')
  const [captchaToken, setCaptchaToken] = useState<string | null>(null)
  const [captchaRound, setCaptchaRound] = useState(0)
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) =>
    setV((p) => ({ ...p, [k]: e.target.value }))

  // lo escrito ANTES de hidratar la isla (HTML pre-renderizado) no se pierde: React
  // conserva el valor del DOM pero su estado empieza vacío y el siguiente render lo borraría.
  // biome-ignore lint/correctness/useExhaustiveDependencies: lectura única del DOM al hidratar
  useLayoutEffect(() => {
    const typed: Partial<typeof v> = {}
    for (const [key, field] of TEXT_FIELDS) {
      const el = document.getElementById(f(field))
      if (
        (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) &&
        el.value.trim()
      ) {
        typed[key] = el.value
      }
    }
    if (Object.keys(typed).length) setV((p) => ({ ...p, ...typed }))
  }, [])

  useEffect(() => {
    if (status === 'sent') document.getElementById('solicitud')?.focus()
  }, [status])

  if (status === 'sent') {
    return (
      <div
        id="solicitud"
        tabIndex={-1}
        role="status"
        className="grid justify-items-start gap-4 rounded-2xl border bg-card p-8 outline-none"
      >
        <CheckCircle2 className="size-10 text-success" aria-hidden="true" />
        <h2 className="font-medium font-serif text-3xl">Recibimos tu solicitud</h2>
        <p className="text-muted-foreground">
          Gracias. Te contactaremos al correo o al celular que nos dejaste para acordar cómo empezar
          a publicar tus inmuebles.
        </p>
        <Button variant="outline" asChild>
          <a href="/">Ver los inmuebles</a>
        </Button>
      </div>
    )
  }

  // En producción la API exige el reto. Sin claves en el servidor el formulario no se puede
  // enviar (la API lo rechaza), así que se dice en vez de dejar intentarlo.
  const captchaUnavailable = Boolean(config?.captchaRequired && !config.captcha)
  const waitingCaptcha = configQuery.isPending || Boolean(config?.captcha && !captchaToken)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!range) return setError('Elige la cantidad aproximada de inmuebles.')
    if (!consent) {
      setConsentMissing(true)
      return setError(CONSENT_REQUIRED_MESSAGE)
    }
    if (captchaUnavailable) return
    if (config?.captcha && !captchaToken) {
      return setError('Completa la verificación de seguridad.')
    }
    setStatus('sending')
    try {
      await sendPartnerRequest({
        companyName: v.companyName,
        nit: v.nit,
        contactName: v.contactName,
        contactRole: v.contactRole,
        email: v.email,
        phone: `${v.dial} ${v.phone}`,
        cities: v.cities,
        propertyRange: range,
        siteOrSocial: v.siteOrSocial,
        message: v.message,
        consent: true,
        consentVersion: CONSENT_TEXTS.partner_request.version,
        website: trap || undefined,
        ...(captchaToken ? { captchaToken } : {}),
      })
      setStatus('sent')
    } catch (err) {
      setStatus('idle')
      // El token del reto sirve una sola vez: tras un envío fallido se pide otro.
      setCaptchaToken(null)
      setCaptchaRound((n) => n + 1)
      setError(
        isApiError(err) && err.status === 429
          ? 'Recibimos varias solicitudes desde tu conexión. Intenta de nuevo más tarde.'
          : isApiError(err) && err.code === 'CAPTCHA_FAILED'
            ? 'No pudimos comprobar la verificación de seguridad. Inténtalo de nuevo.'
            : isApiError(err) && err.status === 400
              ? 'Revisa los datos: correo, celular, NIT (si lo escribiste) y ciudades.'
              : 'No pudimos enviar la solicitud. Intenta de nuevo.',
      )
    }
  }

  return (
    <form
      id="solicitud"
      onSubmit={submit}
      noValidate
      className="grid gap-5 rounded-2xl border bg-card p-5 shadow-[0_30px_80px_-40px_rgb(0_0_0/0.45)] sm:p-8"
      aria-labelledby={f('title')}
    >
      <div className="grid gap-1">
        <h2 id={f('title')} className="font-medium font-serif text-2xl sm:text-3xl">
          Cuéntanos de tu inmobiliaria
        </h2>
        <p className="text-muted-foreground text-sm">
          Déjanos tus datos y te contactamos para empezar a publicar.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Inmobiliaria" htmlFor={f('company')} className="sm:col-span-2">
          <Input
            id={f('company')}
            required
            maxLength={160}
            autoComplete="organization"
            value={v.companyName}
            onChange={set('companyName')}
          />
        </Field>
        <Field label="NIT" hint="(opcional)" htmlFor={f('nit')}>
          <Input
            id={f('nit')}
            inputMode="numeric"
            maxLength={20}
            value={v.nit}
            onChange={set('nit')}
          />
        </Field>
        <Field label="Ciudades donde operan" htmlFor={f('cities')}>
          <Input
            id={f('cities')}
            required
            maxLength={200}
            placeholder="Medellín, Envigado"
            value={v.cities}
            onChange={set('cities')}
          />
        </Field>
        <Field label="Tu nombre" htmlFor={f('name')}>
          <Input
            id={f('name')}
            required
            maxLength={120}
            autoComplete="name"
            value={v.contactName}
            onChange={set('contactName')}
          />
        </Field>
        <Field label="Cargo" hint="(opcional)" htmlFor={f('role')}>
          <Input
            id={f('role')}
            maxLength={80}
            autoComplete="organization-title"
            value={v.contactRole}
            onChange={set('contactRole')}
          />
        </Field>
        <Field label="Correo" htmlFor={f('email')}>
          <Input
            id={f('email')}
            type="email"
            required
            maxLength={254}
            autoComplete="email"
            value={v.email}
            onChange={set('email')}
          />
        </Field>
        <div className="grid min-w-0 content-start gap-1.5">
          <Label htmlFor={f('phone')}>Celular o WhatsApp</Label>
          <div className="grid grid-cols-[6.25rem_minmax(0,1fr)] gap-2">
            <Select value={v.dial} onValueChange={(dial) => setV((p) => ({ ...p, dial }))}>
              <SelectTrigger aria-label="Indicativo del país">
                {/* Solo el indicativo en el botón (la lista muestra el país). */}
                <span className="tabular-nums">{v.dial}</span>
              </SelectTrigger>
              <SelectContent>
                {DIAL_CODES.map((d) => (
                  <SelectItem key={d.code} value={d.code}>
                    {d.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              id={f('phone')}
              type="tel"
              required
              inputMode="tel"
              maxLength={20}
              autoComplete="tel-national"
              placeholder="300 123 4567"
              value={v.phone}
              onChange={set('phone')}
            />
          </div>
        </div>
        <Field label="Inmuebles que manejan" hint="(aprox.)" htmlFor={f('range')}>
          <Select value={range} onValueChange={(r) => setRange(r as PartnerPropertyRange)}>
            <SelectTrigger id={f('range')}>
              <SelectValue placeholder="Elige una cantidad" />
            </SelectTrigger>
            <SelectContent>
              {PARTNER_PROPERTY_RANGES.map((r) => (
                <SelectItem key={r} value={r}>
                  {RANGE_LABELS[r]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Sitio web o redes" hint="(opcional)" htmlFor={f('site')}>
          <Input
            id={f('site')}
            maxLength={200}
            placeholder="instagram.com/tu-inmobiliaria"
            value={v.siteOrSocial}
            onChange={set('siteOrSocial')}
          />
        </Field>
        <Field label="Mensaje" hint="(opcional)" htmlFor={f('message')} className="sm:col-span-2">
          <Textarea
            id={f('message')}
            maxLength={1500}
            rows={3}
            placeholder="Cuéntanos qué tipo de inmuebles manejan o qué te gustaría lograr."
            value={v.message}
            onChange={set('message')}
          />
        </Field>
      </div>
      {/* Campo trampa: invisible y fuera del tabulador; un bot lo llena. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor={f('website')}>No llenar</label>
        <input
          id={f('website')}
          tabIndex={-1}
          autoComplete="off"
          value={trap}
          onChange={(e) => setTrap(e.target.value)}
        />
      </div>
      {/* Autorización (texto exacto y versión en contracts; la API guarda la evidencia). */}
      <ConsentField
        id={f('consent')}
        purpose="partner_request"
        collapsible
        checked={consent}
        onCheckedChange={(c) => {
          setConsent(c)
          if (c) {
            setConsentMissing(false)
            setError((e) => (e === CONSENT_REQUIRED_MESSAGE ? null : e))
          }
        }}
        invalid={consentMissing}
        errorId={f('error')}
      />
      {config?.captcha && (
        <fieldset className="grid min-w-0 gap-2">
          <legend className="mb-2 flex items-center gap-1.5 font-medium text-sm">
            <ShieldCheck className="size-4 text-muted-foreground" aria-hidden="true" />
            Verificación de seguridad
          </legend>
          <CaptchaWidget
            provider={config.captcha.provider}
            siteKey={config.captcha.siteKey}
            action="partner-request"
            resetKey={captchaRound}
            onToken={setCaptchaToken}
          />
          {!captchaToken && (
            <p className="text-muted-foreground text-xs">
              Podrás enviar la solicitud cuando termine la verificación.
            </p>
          )}
        </fieldset>
      )}
      {captchaUnavailable && (
        <p role="status" className="rounded-lg border bg-muted/50 p-3 text-sm">
          Por ahora no podemos recibir solicitudes por este formulario. Inténtalo de nuevo más
          tarde.
        </p>
      )}
      {error && (
        <p id={f('error')} role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <Button
        type="submit"
        size="lg"
        disabled={status === 'sending' || waitingCaptcha || captchaUnavailable}
        className="w-full sm:w-fit"
      >
        {status === 'sending' && <Loader2 className="animate-spin" aria-hidden="true" />}
        Enviar solicitud
      </Button>
    </form>
  )
}
