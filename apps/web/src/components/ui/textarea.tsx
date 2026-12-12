import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'
import { inputClasses } from './input'

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        inputClasses,
        'field-sizing-content h-auto min-h-20 resize-y py-2.5',
        className,
      )}
      {...props}
    />
  )
}
