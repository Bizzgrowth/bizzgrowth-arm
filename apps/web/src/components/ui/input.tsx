import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export const inputClasses = cn(
  'flex h-10 w-full min-w-0 rounded-lg border border-input bg-card px-3 py-2 text-sm text-foreground shadow-xs outline-none',
  'transition-[border-color,box-shadow] duration-200',
  'placeholder:text-muted-foreground/80',
  'file:border-0 file:bg-transparent file:font-medium file:text-sm',
  'hover:border-ring/40',
  'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/20',
  'aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive/20',
  'disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60',
)

export interface InputProps extends ComponentProps<'input'> {
  /** Icono o contenido a la izquierda (decorativo). */
  leading?: ReactNode
  /** Contenido a la derecha (p. ej. botón de mostrar contraseña). */
  trailing?: ReactNode
}

export function Input({ className, type = 'text', leading, trailing, ...props }: InputProps) {
  const input = (
    <input
      type={type}
      data-slot="input"
      className={cn(inputClasses, leading && 'pl-9', trailing && 'pr-10', className)}
      {...props}
    />
  )
  if (!leading && !trailing) return input
  return (
    <div className="relative w-full min-w-0">
      {leading && (
        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground [&_svg]:size-4">
          {leading}
        </span>
      )}
      {input}
      {trailing && <span className="absolute inset-y-0 right-1 flex items-center">{trailing}</span>}
    </div>
  )
}
