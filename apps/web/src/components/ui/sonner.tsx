import type { CSSProperties } from 'react'
import { Toaster as Sonner, type ToasterProps } from 'sonner'
import { useTheme } from '@/lib/theme'
import { TOAST_MS } from '@/lib/toast'

const toasterStyle = {
  '--normal-bg': 'var(--popover)',
  '--normal-text': 'var(--popover-foreground)',
  '--normal-border': 'var(--border)',
} as CSSProperties

/**
 * Toasts (sonner): apilados con animación de resorte, respetan el tema y `prefers-reduced-motion`.
 * ARRIBA a la derecha, justo debajo de la barra superior (64 px + 8), como la
 * mayoría de las apps; abajo chocaban con la burbuja del Asistente. Máximo 3 a la vista
 * (apilados) y los repetidos se agrupan con contador (`@/lib/toast`). Con la ventana del
 * Asistente abierta en escritorio ancho salen a su izquierda (features/assistant/assistant.css).
 */
export function Toaster(props: ToasterProps) {
  const { resolvedTheme } = useTheme()
  return (
    <Sonner
      theme={resolvedTheme}
      position="top-right"
      visibleToasts={3}
      offset={{ top: 72, right: 'calc(20px + var(--assistant-toast-right, 0px))' }}
      mobileOffset={{ top: 72, left: 12, right: 12 }}
      richColors
      closeButton
      duration={TOAST_MS}
      toastOptions={{
        classNames: {
          toast: 'font-sans rounded-xl! shadow-lg!',
          title: 'font-medium',
        },
      }}
      style={toasterStyle}
      {...props}
    />
  )
}
