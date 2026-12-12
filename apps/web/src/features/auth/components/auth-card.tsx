import { m } from 'motion/react'
import type { ReactNode } from 'react'
import { staggerContainer, staggerItem } from '@/motion/presets'

/** Contenedor de los formularios de auth: título + descripción + contenido escalonado. */
export function AuthCard({
  title,
  description,
  children,
  footer,
}: {
  title: ReactNode
  description?: ReactNode
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <m.div
      variants={staggerContainer(0.07)}
      initial="hidden"
      animate="visible"
      className="grid gap-7"
    >
      <m.div variants={staggerItem} className="grid gap-2">
        <h1 className="font-bold text-3xl tracking-tight">{title}</h1>
        {description && <p className="text-muted-foreground">{description}</p>}
      </m.div>
      <m.div variants={staggerItem}>{children}</m.div>
      {footer && (
        <m.div variants={staggerItem} className="text-center text-muted-foreground text-sm">
          {footer}
        </m.div>
      )}
    </m.div>
  )
}
