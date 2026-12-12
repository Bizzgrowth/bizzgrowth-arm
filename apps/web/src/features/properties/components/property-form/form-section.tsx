import type { PropertyCreateInput } from '@inmobiliaria/contracts'
import { m } from 'motion/react'
import type { ReactNode } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { staggerItem } from '@/motion/presets'
import type { PropertyFormValues } from '../../form-schema'

/** API del formulario de propiedad que reciben las secciones. */
export type PropertyFormApi = UseFormReturn<PropertyFormValues, unknown, PropertyCreateInput>

export const NONE = 'none'

export function Section({
  id,
  title,
  description,
  children,
  aside,
}: {
  id: string
  title: string
  description?: string
  children: ReactNode
  aside?: ReactNode
}) {
  return (
    <m.section
      variants={staggerItem}
      aria-labelledby={`${id}-title`}
      id={id}
      className="scroll-mt-24"
    >
      <Card>
        <CardHeader
          className={aside ? 'has-data-[slot=card-action]:grid-cols-[1fr_auto]' : undefined}
        >
          <CardTitle id={`${id}-title`}>{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
          {aside && (
            <div data-slot="card-action" className="col-start-2 row-span-2 row-start-1">
              {aside}
            </div>
          )}
        </CardHeader>
        <CardContent className="grid gap-5">{children}</CardContent>
      </Card>
    </m.section>
  )
}
