import { LayoutDashboard, MessagesSquare, Search } from 'lucide-react'
import { Island, useStaticRender } from '@/public-app/static-render'
import { PartnerForm } from './partner-form'
import { PortalFooter, PortalHeader } from './portal-chrome'

const VALUE = [
  {
    icon: Search,
    title: 'Tus inmuebles frente a quien busca',
    text: 'Aparecen en el portal con fotos, video, mapa y ficha completa; la gente filtra por ciudad, barrio, precio y área.',
  },
  {
    icon: MessagesSquare,
    title: 'Un asistente que responde por ti',
    text: 'Atiende a los interesados por WhatsApp, Instagram y Facebook a cualquier hora, envía inmuebles y agenda visitas.',
  },
  {
    icon: LayoutDashboard,
    title: 'Un panel para tu equipo',
    text: 'Inventario, interesados, citas y conversaciones en un solo lugar, con permisos por rol.',
  },
]

const STEPS = [
  { title: 'Envías la solicitud', text: 'Con los datos de tu inmobiliaria. Toma dos minutos.' },
  {
    title: 'Te contactamos',
    text: 'Revisamos la solicitud y acordamos contigo cómo empezar a publicar.',
  },
  {
    title: 'Creamos tu cuenta',
    text: 'Te damos acceso al panel y tus inmuebles empiezan a aparecer en el portal.',
  },
]

/**
 * `/publica-con-nosotros`: página para inmobiliarias. Propuesta de valor SIN precios
 * ni planes y formulario de solicitud (no es un registro: la plataforma revisa y crea la cuenta).
 */
export function PartnerPage() {
  const isStatic = useStaticRender()
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <PortalHeader />
      <main className="flex-1">
        <section
          aria-labelledby="publica-titulo"
          className="mx-auto grid w-full max-w-[100rem] gap-12 px-4 pt-10 pb-16 sm:px-6 sm:pt-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,36rem)] lg:gap-16 lg:px-10 lg:pt-20 lg:pb-24 xl:grid-cols-[minmax(0,1fr)_minmax(0,40rem)]"
        >
          <div className="hero-enter grid content-start gap-8 lg:sticky lg:top-24 lg:self-start">
            <div className="grid gap-5">
              <h1
                id="publica-titulo"
                className="max-w-[14ch] font-medium font-serif text-[2.6rem] leading-[1.02] tracking-[-0.02em] sm:text-6xl"
              >
                Publica tus inmuebles con nosotros
              </h1>
              <p className="max-w-xl text-lg text-muted-foreground">
                Para inmobiliarias de Colombia que quieren llegar a más compradores y arrendatarios,
                con un asistente que atiende a cada interesado.
              </p>
            </div>
            <ul className="grid gap-6">
              {VALUE.map((item) => (
                <li key={item.title} className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-4">
                  <span className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <item.icon className="size-5" aria-hidden="true" />
                  </span>
                  <span className="grid gap-1">
                    <span className="font-semibold">{item.title}</span>
                    <span className="text-muted-foreground">{item.text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="relative min-w-0">
            {isStatic ? <Island name="partner-form" /> : <PartnerForm />}
          </div>
        </section>
        <section aria-labelledby="como-funciona" className="border-t bg-muted/30">
          <div className="mx-auto grid w-full max-w-[100rem] gap-8 px-4 py-16 sm:px-6 lg:px-10 lg:py-20">
            <h2 id="como-funciona" className="font-medium font-serif text-3xl sm:text-4xl">
              Cómo funciona
            </h2>
            <ol className="grid gap-8 md:grid-cols-3">
              {STEPS.map((s, i) => (
                <li key={s.title} className="grid content-start gap-2">
                  <span className="font-serif text-5xl text-primary tabular-nums">{i + 1}</span>
                  <span className="font-semibold text-lg">{s.title}</span>
                  <span className="text-muted-foreground">{s.text}</span>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </main>
      <PortalFooter />
    </div>
  )
}
