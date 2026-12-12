import { type ErrorComponentProps, Link, useRouter } from '@tanstack/react-router'
import { ChevronDown, LayoutDashboard, RotateCcw, WifiOff } from 'lucide-react'
import { m } from 'motion/react'
import { BrandIllustration } from '@/components/brand'
import { Button } from '@/components/ui/button'
import { isApiError } from '@/lib/api-client'
import { staggerContainer, staggerItem } from '@/motion/presets'

/** Error de ruta (loader/render): ilustración, mensaje claro, reintento y salida segura. */
export function RouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter()
  const offline = isApiError(error) && error.isNetworkError
  const message = isApiError(error)
    ? error.message
    : 'Ocurrió un error inesperado al cargar esta sección. Ya puedes intentarlo de nuevo.'
  const retry = () => {
    reset()
    void router.invalidate()
  }
  return (
    <div className="flex min-h-[65vh] items-center justify-center px-4 py-10">
      <m.div
        variants={staggerContainer(0.07, 0.1)}
        initial="hidden"
        animate="visible"
        className="grid max-w-md justify-items-center gap-4 text-center"
        role="alert"
      >
        <BrandIllustration variant="error" className="size-36" />
        <m.h1 variants={staggerItem} className="font-bold text-2xl tracking-tight">
          {offline ? 'Sin conexión con el servidor' : 'No pudimos mostrar esta página'}
        </m.h1>
        <m.p variants={staggerItem} className="flex items-start gap-2 text-muted-foreground">
          {offline && <WifiOff className="mt-1 size-4 shrink-0" aria-hidden="true" />}
          {offline ? 'Revisa tu conexión a internet y vuelve a intentarlo.' : message}
        </m.p>
        <m.div variants={staggerItem} className="mt-1 flex flex-wrap justify-center gap-3">
          <Button onClick={retry}>
            <RotateCcw />
            Reintentar
          </Button>
          <Button variant="outline" asChild>
            <Link to="/dashboard">
              <LayoutDashboard />
              Ir al dashboard
            </Link>
          </Button>
        </m.div>
        {import.meta.env.DEV && error instanceof Error && (
          <m.details variants={staggerItem} className="group mt-2 w-full text-left">
            <summary className="flex list-none items-center justify-center gap-1 text-muted-foreground text-xs [&::-webkit-details-marker]:hidden">
              Detalles técnicos
              <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
            </summary>
            <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-muted p-3 text-xs">
              {error.stack ?? error.message}
            </pre>
          </m.details>
        )}
      </m.div>
    </div>
  )
}
