import { Check, Copy } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useEffect, useState } from 'react'
import { Button, type ButtonProps } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Copia `value` al portapapeles; el icono cambia a ✓ con una transición breve. */
export function CopyButton({
  value,
  label = 'Copiar',
  copiedLabel = 'Copiado',
  showLabel = false,
  className,
  variant = 'outline',
  size,
  onCopied,
}: {
  value: string
  label?: string
  copiedLabel?: string
  showLabel?: boolean
  className?: string
  variant?: ButtonProps['variant']
  size?: ButtonProps['size']
  onCopied?: () => void
}) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1800)
    return () => clearTimeout(t)
  }, [copied])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      // Navegadores sin API de portapapeles (o sin permiso): selección manual.
      const area = document.createElement('textarea')
      area.value = value
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      document.execCommand?.('copy')
      area.remove()
    }
    setCopied(true)
    onCopied?.()
  }

  return (
    <Button
      type="button"
      variant={variant}
      size={size ?? (showLabel ? 'sm' : 'icon-sm')}
      onClick={copy}
      aria-label={copied ? copiedLabel : label}
      className={cn('shrink-0', className)}
    >
      <span className="relative inline-flex size-4 items-center justify-center">
        <AnimatePresence initial={false} mode="popLayout">
          {copied ? (
            <m.span
              key="ok"
              initial={{ scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.4, opacity: 0 }}
              className="text-success"
            >
              <Check className="size-4" />
            </m.span>
          ) : (
            <m.span
              key="copy"
              initial={{ scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.4, opacity: 0 }}
            >
              <Copy className="size-4" />
            </m.span>
          )}
        </AnimatePresence>
      </span>
      {showLabel && <span>{copied ? copiedLabel : label}</span>}
      <span className="sr-only" aria-live="polite">
        {copied ? copiedLabel : ''}
      </span>
    </Button>
  )
}
