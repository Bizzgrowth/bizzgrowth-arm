import { Link } from '@tanstack/react-router'
import { CalendarCheck, CheckCheck, House, MapPin, MessageCircle, Sparkles } from 'lucide-react'
import { AnimatePresence, m, useReducedMotion } from 'motion/react'
import { type ReactNode, useEffect, useState } from 'react'
import { BrandIsotipo, BrandLogo } from '@/components/brand'
import { cn } from '@/lib/utils'
import { ease } from '@/motion/presets'
import './auth-hero.css'

/**
 * Foto única de las pantallas de acceso: Bogotá de día con la Torre Colpatria (Pexels License: uso
 * libre, atribución no obligatoria; se acredita igual). Recorte 3:2 centrado en la torre, WebP
 * 1440/760 en `public/img/` (créditos en `public/img/CREDITOS.md`).
 */
export const HERO_PHOTO = {
  src: '/img/hero-login-bogota.webp',
  srcSm: '/img/hero-login-bogota-sm.webp',
  author: 'Santiago Boada',
  url: 'https://www.pexels.com/photo/a-tall-building-in-the-middle-of-a-city-7613833/',
  // x: la torre al centro del panel casi cuadrado; y: en las franjas móviles, la corona y el cielo.
  position: '50% 42%',
} as const

/** La foto con un "Ken Burns" lento (escala/traslación en el compositor; nada con movimiento reducido). */
function PhotoLayer({ sizes }: { sizes: string }) {
  return (
    <div aria-hidden="true" className="absolute inset-0 overflow-hidden bg-[#0b1220]">
      <img
        src={HERO_PHOTO.src}
        srcSet={`${HERO_PHOTO.srcSm} 760w, ${HERO_PHOTO.src} 1440w`}
        sizes={sizes}
        width={1440}
        height={960}
        alt=""
        decoding="async"
        fetchPriority="high"
        style={{ objectPosition: HERO_PHOTO.position }}
        className="size-full object-cover motion-safe:animate-[ken-burns_26s_ease-in-out_infinite_alternate]"
      />
    </div>
  )
}

type ChatMsg =
  | { kind: 'lead'; text: string }
  | { kind: 'bot'; text: string }
  | { kind: 'listing' }
  | { kind: 'typing' }

/** Guion de la conversación: [momento (ms), mensaje]. */
const SCRIPT: [number, ChatMsg][] = [
  [500, { kind: 'lead', text: 'Hola 👋 ¿tienen apartamentos en arriendo en Laureles?' }],
  [1300, { kind: 'typing' }],
  [2500, { kind: 'bot', text: 'Claro que sí. Este te puede gustar:' }],
  [3200, { kind: 'listing' }],
  [4700, { kind: 'lead', text: '¡Me encanta! ¿Lo puedo ver el sábado?' }],
  [5400, { kind: 'typing' }],
  [6600, { kind: 'bot', text: 'Listo: sábado 10:00 a. m. Te envío la ubicación 📍' }],
]
const LOOP_MS = 13000

function useChatScript() {
  const reduce = useReducedMotion()
  const [cycle, setCycle] = useState(0)
  const [step, setStep] = useState(reduce ? SCRIPT.length : 0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `cycle` reinicia el guion en bucle
  useEffect(() => {
    if (reduce) {
      setStep(SCRIPT.length)
      return
    }
    setStep(0)
    const timers = SCRIPT.map(([at], i) => globalThis.setTimeout(() => setStep(i + 1), at))
    timers.push(globalThis.setTimeout(() => setCycle((c) => c + 1), LOOP_MS))
    return () => {
      for (const t of timers) globalThis.clearTimeout(t)
    }
  }, [reduce, cycle])
  // El indicador "escribiendo…" solo se ve mientras es el último paso.
  const shown = SCRIPT.slice(0, step)
    .map(([, msg]) => msg)
    .filter((msg, i, all) => msg.kind !== 'typing' || i === all.length - 1)
  return { shown, cycle }
}

function Bubble({ msg }: { msg: ChatMsg }) {
  if (msg.kind === 'typing') {
    return (
      <div className="flex w-fit items-center gap-1 rounded-2xl rounded-tl-md bg-white/14 px-3.5 py-3">
        {[0, 1, 2].map((d) => (
          <span
            key={d}
            className="size-1.5 animate-[typing-dot_1.1s_ease-in-out_infinite] rounded-full bg-white/80"
            style={{ animationDelay: `${d * 0.15}s` }}
          />
        ))}
      </div>
    )
  }
  if (msg.kind === 'listing') {
    return (
      <div className="flex w-[15.5rem] items-center gap-3 rounded-2xl rounded-tl-md bg-white/14 p-2 pr-3">
        {/* Fachada con balcones (la misma foto del banner de marca: ya en caché, 16 KB). */}
        <img
          src="/brand/banner/torre-atardecer-640.webp"
          alt=""
          width={640}
          height={427}
          decoding="async"
          className="size-12 shrink-0 rounded-xl object-cover"
          style={{ objectPosition: '55% 50%' }}
        />
        <div className="grid min-w-0 gap-0.5 text-xs">
          <span className="truncate font-semibold text-[0.8125rem] text-white">
            Apto. 2 alcobas · Laureles
          </span>
          <span className="text-white/70">78 m² · Piso 9 · Balcón</span>
          <span className="font-semibold text-[#8fd3b4]">$2.400.000 / mes</span>
        </div>
      </div>
    )
  }
  const lead = msg.kind === 'lead'
  return (
    <div
      className={cn(
        'max-w-[16.5rem] px-3.5 py-2 text-[0.8125rem] leading-snug',
        lead
          ? 'justify-self-end rounded-2xl rounded-tr-md bg-[#1f8f5f]/85 text-white'
          : 'rounded-2xl rounded-tl-md bg-white/14 text-white/95',
      )}
    >
      {msg.text}
      {lead && (
        <CheckCheck className="ml-1.5 inline size-3.5 align-[-2px] text-[#8fe3ff]" aria-hidden />
      )}
    </div>
  )
}

/** Vista previa animada de una conversación por WhatsApp atendida por el asistente. */
function ChatPreview() {
  const { shown, cycle } = useChatScript()
  return (
    <div className="w-[21rem] overflow-hidden rounded-[1.4rem] border border-white/15 auth-chat-card backdrop-blur-xl backdrop-saturate-150">
      <div className="flex items-center gap-2.5 border-white/10 border-b px-4 py-3">
        <BrandIsotipo size={30} className="rounded-[9px]" />
        <div className="grid flex-1 leading-tight">
          <span className="font-semibold text-sm text-white">Asistente Bizzgrowth ARM</span>
          <span className="flex items-center gap-1.5 text-[0.6875rem] text-white/65">
            <span className="relative flex size-1.5">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-[#4ade80] opacity-70 motion-reduce:hidden" />
              <span className="relative inline-flex size-1.5 rounded-full bg-[#4ade80]" />
            </span>
            en línea · responde al instante
          </span>
        </div>
        <MessageCircle className="size-4 text-white/50" aria-hidden="true" />
      </div>
      <div className="grid h-[17rem] content-end gap-2 overflow-hidden px-3.5 pt-6 pb-3.5 auth-chat-fade">
        <AnimatePresence initial={false} mode="popLayout">
          {shown.map((msg, i) => (
            <m.div
              // biome-ignore lint/suspicious/noArrayIndexKey: el guion es estático; la clave incluye el ciclo
              key={`${cycle}-${i}-${msg.kind}`}
              layout="position"
              initial={{ opacity: 0, y: 10, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.06 } }}
              transition={{ duration: 0.38, ease: ease.outExpo }}
              className={cn('grid', msg.kind === 'lead' && 'justify-items-end')}
              style={{ transformOrigin: msg.kind === 'lead' ? '100% 100%' : '0% 100%' }}
            >
              <Bubble msg={msg} />
            </m.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  )
}

const HIGHLIGHTS = [
  { icon: MessageCircle, text: 'Atiende por WhatsApp 24/7' },
  { icon: CalendarCheck, text: 'Agenda visitas por ti' },
  { icon: House, text: 'Inventario siempre al día' },
]

function PhotoCredit({ className }: { className?: string }) {
  return (
    <a
      href={HERO_PHOTO.url}
      target="_blank"
      rel="noreferrer"
      className={cn(
        'rounded-sm text-[0.6875rem] text-white/60 outline-none transition-colors hover:text-white/85 focus-visible:ring-2 focus-visible:ring-ring/60',
        className,
      )}
    >
      Foto: {HERO_PHOTO.author} · Pexels
      <span className="sr-only"> (abre en otra pestaña)</span>
    </a>
  )
}

/**
 * Espera a la fuente de títulos (máx. 700 ms) antes de mostrar el texto del panel: así el cambio
 * de fuente de respaldo → Plus Jakarta no desplaza el bloque (CLS 0). Mientras, `invisible`
 * (no cuenta como desplazamiento) y luego entra con su animación.
 */
function useDisplayFontReady(timeout = 700) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let done = false
    const finish = () => {
      if (!done) {
        done = true
        setReady(true)
      }
    }
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined
    if (!fonts?.load) {
      finish()
      return
    }
    fonts.load('700 48px "Plus Jakarta Sans Variable"', 'Tu inmobiliaria').then(finish, finish)
    const t = globalThis.setTimeout(finish, timeout)
    return () => globalThis.clearTimeout(t)
  }, [timeout])
  return ready
}

/** Panel fotográfico de las pantallas de acceso (escritorio). */
export function AuthHero() {
  const fontReady = useDisplayFontReady()
  return (
    <aside
      aria-label="Bizzgrowth ARM"
      className="relative hidden p-3 lg:flex lg:w-[52%] xl:w-[55%]"
    >
      <div className="relative flex w-full flex-col overflow-hidden rounded-[1.75rem] text-white shadow-xl ring-1 ring-black/5 dark:ring-white/10">
        <PhotoLayer sizes="(min-width: 1024px) 55vw, 100vw" />
        {/* Velos: tinte de marca arriba a la izquierda + degradado inferior para el texto (la foto
            es de día y con el cielo claro: el degradado sube más para que el titular se lea). */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 auth-hero-veil" />

        <div className="relative z-10 flex items-center justify-between p-7 xl:p-9">
          <Link to="/" aria-label="Ir al portal de inmuebles" className="rounded-lg">
            <BrandLogo variant="dark" size={36} />
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-white/85 text-xs backdrop-blur-md">
            <MapPin className="size-3.5" aria-hidden="true" />
            Hecho para inmobiliarias de Colombia
          </span>
        </div>

        <div
          className={cn(
            'relative z-10 mt-auto grid gap-8 p-7 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-end xl:p-9',
            !fontReady && 'invisible',
          )}
        >
          <m.div
            initial={{ opacity: 0, y: 16 }}
            animate={fontReady ? { opacity: 1, y: 0 } : undefined}
            transition={{ duration: 0.7, ease: ease.outExpo, delay: 0.1 }}
            className="grid max-w-xl gap-5"
          >
            <span className="inline-flex w-fit items-center gap-2 rounded-full bg-[rgb(8_12_22/0.5)] px-3 py-1 font-medium text-[#8fd3b4] text-xs ring-1 ring-[#8fd3b4]/35 backdrop-blur-md">
              <Sparkles className="size-3.5" aria-hidden="true" />
              CRM inmobiliario con IA
            </span>
            <h2 className="font-bold font-display text-4xl leading-[1.08] tracking-[-0.03em] xl:text-[2.85rem]">
              Tu inmobiliaria responde en segundos, de día y de noche.
            </h2>
            <p className="max-w-md text-base text-white/75 leading-relaxed">
              El Empleado IA atiende cada mensaje de WhatsApp, califica al cliente y agenda la
              visita mientras tu equipo cierra negocios.
            </p>
            <ul className="flex flex-wrap gap-2">
              {HIGHLIGHTS.map((h) => (
                <li
                  key={h.text}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/8 px-3 py-1.5 text-white/85 text-xs backdrop-blur-md"
                >
                  <h.icon className="size-3.5 text-[#8fd3b4]" aria-hidden="true" />
                  {h.text}
                </li>
              ))}
            </ul>
          </m.div>
          <m.div
            initial={{ opacity: 0, y: 24, scale: 0.97 }}
            animate={fontReady ? { opacity: 1, y: 0, scale: 1 } : undefined}
            transition={{ duration: 0.8, ease: ease.outExpo, delay: 0.25 }}
            className="hidden xl:block"
          >
            <ChatPreview />
          </m.div>
        </div>
        <div className="relative z-10 flex justify-end px-7 pb-4 xl:px-9">
          <PhotoCredit />
        </div>
      </div>
    </aside>
  )
}

/** Cabecera fotográfica compacta para móvil/tableta (el panel grande solo se ve en escritorio). */
export function AuthPhotoHeader({ children }: { children?: ReactNode }) {
  return (
    // <header>: el logo y el crédito de la foto quedan en un punto de referencia (axe `region`).
    <header className="relative h-52 shrink-0 overflow-hidden text-white sm:h-64 lg:hidden">
      <PhotoLayer sizes="100vw" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 auth-header-veil" />
      <div className="relative z-10 flex h-full flex-col justify-between p-4 sm:p-6">
        {children}
        <div className="flex justify-end">
          {/* Sobre la foto (ciudad con mucho detalle): fondo translúcido para que se lea. */}
          <PhotoCredit className="rounded-full bg-background/70 px-2 py-0.5 text-muted-foreground backdrop-blur-sm hover:text-foreground" />
        </div>
      </div>
    </header>
  )
}
