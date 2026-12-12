import type { PublicProperty, PublicTenant } from '@inmobiliaria/contracts'
import { MessageCircle, Phone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { contactHref, propertyWhatsappText } from './format'

/*
 * Contacto de la ficha pública: SOLO lo inicia el cliente. Los formularios («Me interesa»,
 * «Solicitar visita») se retiraron el un robot podía enviarlos con números de terceros
 * y hacer que la línea de WhatsApp escribiera a desconocidos.
 *  - WhatsApp de la inmobiliaria: «Agendar visita por WhatsApp» (verde) con el mensaje del inmueble
 *    (plantilla de Configuración › General y enlace de la ficha) y, si además publicó un
 *    teléfono de llamadas, «Llamar».
 *  - Solo teléfono (`contactChannel = 'phone'`): solo «Llamar».
 * La reservada no lleva contacto directo (quien llama no pinta esto).
 */

export interface PropertyContact {
  /** `wa.me` con el mensaje del inmueble. */
  whatsapp: string | null
  /** `tel:` de la inmobiliaria. */
  call: string | null
}

export function propertyContactOf(p: PublicProperty, tenant: PublicTenant): PropertyContact {
  const phone = tenant.contactPhone
  if (!phone) return { whatsapp: null, call: null }
  if (tenant.contactChannel === 'phone')
    return { whatsapp: null, call: contactHref('phone', phone, '') }
  const text = propertyWhatsappText(
    { ...p, tenant: { slug: tenant.slug } },
    tenant.publicSettings.whatsapp_message,
  )
  const callPhone = tenant.publicSettings.contact_phone
  return {
    whatsapp: contactHref('whatsapp', phone, text),
    call: callPhone ? contactHref('phone', callPhone, '') : null,
  }
}

const WHATSAPP_CLASS =
  'bg-[#1f7a46] text-white shadow-sm hover:-translate-y-px hover:bg-[#19683b] hover:shadow-md'

export const WHATSAPP_LABEL = 'Agendar visita por WhatsApp'

/**
 * Botones de contacto. `card` (escritorio): uno debajo del otro, a todo el ancho de la tarjeta.
 * `bar` (barra fija del celular): en una fila; «Llamar» queda compacto (solo el icono por debajo
 * de 420 px; el nombre sigue para lectores de pantalla) para que el principal no se corte.
 */
export function ContactActions({
  contact,
  layout,
}: {
  contact: PropertyContact
  layout: 'card' | 'bar'
}) {
  const bar = layout === 'bar'
  const callOnly = !contact.whatsapp
  return (
    <div className={cn(bar ? 'flex gap-2' : 'grid gap-2.5')}>
      {contact.whatsapp && (
        <Button
          asChild
          size="lg"
          className={cn(WHATSAPP_CLASS, 'h-12 min-w-0', bar && 'flex-1 px-4 text-[0.9375rem]')}
        >
          <a href={contact.whatsapp} target="_blank" rel="noopener noreferrer">
            <MessageCircle className="size-5" aria-hidden="true" />
            <span className="truncate">{WHATSAPP_LABEL}</span>
          </a>
        </Button>
      )}
      {contact.call && (
        <Button
          asChild
          size="lg"
          variant={callOnly ? 'default' : 'outline'}
          className={cn(
            'h-12',
            bar && (callOnly ? 'flex-1' : 'px-4 max-[419px]:w-12 max-[419px]:px-0'),
          )}
        >
          <a href={contact.call}>
            <Phone className="size-5" aria-hidden="true" />
            <span className={cn(bar && !callOnly && 'max-[419px]:sr-only')}>Llamar</span>
          </a>
        </Button>
      )}
    </div>
  )
}

/** Línea de ayuda bajo los botones de la tarjeta (qué pasa al tocarlos). */
export function contactHint(contact: PropertyContact): string | null {
  if (contact.whatsapp) {
    return 'Escríbenos por WhatsApp: te mostramos los horarios disponibles y agendamos tu visita.'
  }
  return contact.call ? 'Llámanos para resolver tus dudas y agendar tu visita.' : null
}
