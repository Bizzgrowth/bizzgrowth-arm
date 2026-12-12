import type { PropertyDetail } from '@inmobiliaria/contracts'
import { isRedacted } from '@inmobiliaria/contracts'
import { BookmarkCheck, Phone } from 'lucide-react'
import { m } from 'motion/react'
import { formatPhone } from '@/components/shared/phone-input'
import { slideUp } from '@/motion/presets'

/*
 * Aviso interno de la ficha cuando la propiedad está «Reservada»: qué cambia (portal con
 * cinta y sin solicitudes, el asistente no agenda) y el recordatorio de avisar al propietario.
 * El aviso automático al propietario sale por WhatsApp o correo SOLO si la inmobiliaria tiene
 * un canal o correo configurado y el propietario los acepta; si no, este es el único aviso.
 */
export function ReservedNotice({ property: p }: { property: PropertyDetail }) {
  if (p.status !== 'reserved') return null
  const phone = p.owner && !isRedacted(p.owner.phone) ? p.owner.phone : null
  return (
    <m.section
      variants={slideUp}
      initial="hidden"
      animate="visible"
      aria-label="Propiedad reservada"
      className="flex gap-3 rounded-2xl border border-warning/45 bg-warning/10 p-4 text-sm"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-warning/25 text-warning-foreground dark:text-warning">
        <BookmarkCheck className="size-4.5" aria-hidden="true" />
      </span>
      <div className="grid min-w-0 flex-1 gap-1.5">
        <p className="font-semibold">Propiedad reservada</p>
        <p className="text-pretty text-muted-foreground">
          En el portal se ve con la cinta «Reservada» y sin los botones de WhatsApp ni Llamar. El
          Empleado IA le dice a los clientes que está reservada y no agenda visitas. Si se cae la
          reserva, vuelve a ponerla como Activa.
        </p>
        {p.owner ? (
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-pretty">
            <Phone className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>
              Avisamos a <strong className="font-medium">{p.owner.name}</strong> por WhatsApp o
              correo si hay un canal configurado; si no, avísale tú
              {phone ? (
                <>
                  {' '}
                  al{' '}
                  <a
                    className="font-medium underline-offset-2 hover:underline"
                    href={`tel:${phone}`}
                  >
                    {formatPhone(phone)}
                  </a>
                </>
              ) : null}
              .
            </span>
          </p>
        ) : (
          <p className="text-muted-foreground">Esta propiedad no tiene propietario asignado.</p>
        )}
      </div>
    </m.section>
  )
}
